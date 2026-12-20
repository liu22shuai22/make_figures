//! Local reverse proxy so the desktop WebView can call the public API.
//!
//! The deployed server does not answer CORS preflight for the Tauri origin, so
//! the window talks to this localhost proxy. The proxy forwards `/api` to
//! `http://121.199.255.109` and adds the CORS headers the WebView requires.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;
use std::time::Duration;

pub const SERVER_ORIGIN: &str = "http://121.199.255.109";

const MAX_HEADER_BYTES: usize = 64 * 1024;
const MAX_BODY_BYTES: usize = 20 * 1024 * 1024;

pub fn start() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|error| format!("bind proxy: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| format!("proxy addr: {error}"))?
        .port();
    thread::Builder::new()
        .name("semantic-sand-proxy".into())
        .spawn(move || {
            for incoming in listener.incoming() {
                let Ok(stream) = incoming else { continue };
                thread::spawn(move || {
                    let _ = handle_client(stream);
                });
            }
        })
        .map_err(|error| format!("spawn proxy: {error}"))?;
    Ok(port)
}

pub fn wait_for_server(timeout: Duration) -> Result<(), String> {
    let url = format!("{SERVER_ORIGIN}/api/fonts");
    let agent = upstream_agent(Duration::from_secs(8));
    let started = std::time::Instant::now();
    let mut last_error = String::from("not started");
    while started.elapsed() < timeout {
        match agent.get(&url).call() {
            Ok(response) if response.status() < 500 => return Ok(()),
            Ok(response) => last_error = format!("HTTP {}", response.status()),
            Err(ureq::Error::Status(code, _)) if code < 500 => return Ok(()),
            Err(error) => last_error = error.to_string(),
        }
        thread::sleep(Duration::from_millis(400));
    }
    Err(format!(
        "cannot reach server {url}: {last_error}"
    ))
}

fn upstream_agent(read_timeout: Duration) -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(read_timeout)
        .timeout_write(Duration::from_secs(120))
        .redirects(5)
        .build()
}

fn handle_client(stream: TcpStream) -> Result<(), String> {
    stream
        .set_read_timeout(Some(Duration::from_secs(30)))
        .map_err(|error| error.to_string())?;
    stream
        .set_write_timeout(Some(Duration::from_secs(600)))
        .map_err(|error| error.to_string())?;
    let mut reader = BufReader::new(stream);
    let request = read_request(&mut reader)?;
    let origin = request.header("origin").unwrap_or("").to_string();
    let stream = reader.get_mut();

    if request.method.eq_ignore_ascii_case("OPTIONS") {
        return write_preflight(stream, &origin, request.header("access-control-request-headers"));
    }
    if !api_path(&request.path) {
        return write_simple(stream, 404, "text/plain; charset=utf-8", b"not found", &origin);
    }
    if !matches!(
        request.method.to_ascii_uppercase().as_str(),
        "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD"
    ) {
        return write_simple(stream, 405, "text/plain; charset=utf-8", b"method not allowed", &origin);
    }

    match forward(&request) {
        Ok(response) => write_upstream(stream, response, &origin),
        Err(error) => write_simple(
            stream,
            502,
            "text/plain; charset=utf-8",
            error.as_bytes(),
            &origin,
        ),
    }
}

struct Incoming {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl Incoming {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
}

fn read_request(reader: &mut BufReader<TcpStream>) -> Result<Incoming, String> {
    let mut raw_headers = Vec::new();
    loop {
        let mut line = Vec::new();
        let read = reader
            .read_until(b'\n', &mut line)
            .map_err(|error| format!("read header: {error}"))?;
        if read == 0 {
            return Err("client closed before headers".into());
        }
        raw_headers.extend_from_slice(&line);
        if raw_headers.len() > MAX_HEADER_BYTES {
            return Err("headers too large".into());
        }
        if line == b"\r\n" || line == b"\n" {
            break;
        }
    }
    let text = String::from_utf8(raw_headers).map_err(|_| "headers are not utf-8".to_string())?;
    let mut lines = text.split("\r\n");
    let request_line = lines.next().unwrap_or("").trim();
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts.next().unwrap_or("").to_string();
    if method.is_empty() || path.is_empty() {
        return Err("bad request line".into());
    }
    let mut headers = Vec::new();
    for line in lines {
        if line.is_empty() {
            continue;
        }
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        headers.push((name.trim().to_string(), value.trim().to_string()));
    }
    let incoming = Incoming {
        method,
        path,
        headers,
        body: Vec::new(),
    };
    let body = read_body(reader, &incoming)?;
    Ok(Incoming { body, ..incoming })
}

fn read_body(reader: &mut BufReader<TcpStream>, request: &Incoming) -> Result<Vec<u8>, String> {
    if request
        .header("transfer-encoding")
        .is_some_and(|value| value.to_ascii_lowercase().contains("chunked"))
    {
        return read_chunked(reader);
    }
    let Some(length) = request.header("content-length") else {
        return Ok(Vec::new());
    };
    let length: usize = length
        .parse()
        .map_err(|_| "bad content-length".to_string())?;
    if length > MAX_BODY_BYTES {
        return Err("request body too large".into());
    }
    let mut body = vec![0; length];
    reader
        .read_exact(&mut body)
        .map_err(|error| format!("read body: {error}"))?;
    Ok(body)
}

fn read_chunked(reader: &mut BufReader<TcpStream>) -> Result<Vec<u8>, String> {
    let mut body = Vec::new();
    loop {
        let mut line = String::new();
        reader
            .read_line(&mut line)
            .map_err(|error| format!("read chunk size: {error}"))?;
        let size_text = line.trim().split(';').next().unwrap_or("").trim();
        let size = usize::from_str_radix(size_text, 16).map_err(|_| "bad chunk size".to_string())?;
        if size == 0 {
            let mut trailer = String::new();
            let _ = reader.read_line(&mut trailer);
            break;
        }
        if body.len() + size > MAX_BODY_BYTES {
            return Err("request body too large".into());
        }
        let mut chunk = vec![0; size];
        reader
            .read_exact(&mut chunk)
            .map_err(|error| format!("read chunk: {error}"))?;
        body.extend_from_slice(&chunk);
        let mut crlf = [0; 2];
        reader
            .read_exact(&mut crlf)
            .map_err(|error| format!("read chunk end: {error}"))?;
    }
    Ok(body)
}

fn api_path(path: &str) -> bool {
    let path_only = path.split('?').next().unwrap_or(path);
    if path_only.contains("..") {
        return false;
    }
    path_only == "/api" || path_only.starts_with("/api/")
}

fn forward(request: &Incoming) -> Result<ureq::Response, String> {
    let url = format!("{SERVER_ORIGIN}{}", request.path);
    let agent = upstream_agent(Duration::from_secs(600));
    let mut outbound = agent.request(&request.method, &url);
    for (name, value) in &request.headers {
        if hop_by_hop(name) || name.eq_ignore_ascii_case("host") || name.eq_ignore_ascii_case("origin")
        {
            continue;
        }
        outbound = outbound.set(name, value);
    }
    outbound = outbound.set("Host", "121.199.255.109");
    let result = if request.body.is_empty()
        && matches!(
            request.method.to_ascii_uppercase().as_str(),
            "GET" | "HEAD" | "DELETE"
        ) {
        outbound.call()
    } else {
        outbound.send_bytes(&request.body)
    };
    match result {
        Ok(response) => Ok(response),
        Err(ureq::Error::Status(_, response)) => Ok(response),
        Err(error) => Err(format!("upstream request failed: {error}")),
    }
}

fn hop_by_hop(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "connection"
            | "keep-alive"
            | "proxy-authenticate"
            | "proxy-authorization"
            | "proxy-connection"
            | "te"
            | "trailers"
            | "transfer-encoding"
            | "upgrade"
            | "content-length"
            | "accept-encoding"
    )
}

fn write_upstream(stream: &mut TcpStream, response: ureq::Response, origin: &str) -> Result<(), String> {
    let status = response.status();
    let reason = response.status_text().to_string();
    let content_type = response.header("content-type").unwrap_or("").to_string();
    let content_length = response
        .header("content-length")
        .and_then(|value| value.parse::<usize>().ok());
    let stream_body = content_type.contains("text/event-stream") || content_length.is_none();
    let mut header_lines = Vec::new();
    for name in response.headers_names() {
        if hop_by_hop(&name)
            || name.eq_ignore_ascii_case("content-length")
            || name.to_ascii_lowercase().starts_with("access-control-")
        {
            continue;
        }
        if let Some(value) = response.header(&name) {
            header_lines.push(format!("{name}: {value}"));
        }
    }
    let mut reader = response.into_reader();
    let mut head = format!("HTTP/1.1 {status} {reason}\r\n");
    for line in header_lines {
        head.push_str(&line);
        head.push_str("\r\n");
    }
    head.push_str(&cors_headers(origin));
    head.push_str("Connection: close\r\n");
    if stream_body {
        head.push_str("Transfer-Encoding: chunked\r\n\r\n");
        stream
            .write_all(head.as_bytes())
            .map_err(|error| error.to_string())?;
        let mut buffer = [0; 16 * 1024];
        loop {
            let read = reader
                .read(&mut buffer)
                .map_err(|error| format!("read upstream: {error}"))?;
            if read == 0 {
                break;
            }
            let chunk_head = format!("{read:X}\r\n");
            stream
                .write_all(chunk_head.as_bytes())
                .and_then(|_| stream.write_all(&buffer[..read]))
                .and_then(|_| stream.write_all(b"\r\n"))
                .and_then(|_| stream.flush())
                .map_err(|error| error.to_string())?;
        }
        stream
            .write_all(b"0\r\n\r\n")
            .and_then(|_| stream.flush())
            .map_err(|error| error.to_string())?;
        return Ok(());
    }

    let length = content_length.unwrap_or(0);
    let mut body = vec![0; length];
    reader
        .read_exact(&mut body)
        .map_err(|error| format!("read upstream body: {error}"))?;
    head.push_str(&format!("Content-Length: {length}\r\n\r\n"));
    stream
        .write_all(head.as_bytes())
        .and_then(|_| stream.write_all(&body))
        .and_then(|_| stream.flush())
        .map_err(|error| error.to_string())
}

fn write_preflight(stream: &mut TcpStream, origin: &str, requested_headers: Option<&str>) -> Result<(), String> {
    let allow_headers = requested_headers.unwrap_or("authorization, content-type, accept");
    let mut response = String::from("HTTP/1.1 204 No Content\r\n");
    response.push_str(&cors_headers(origin));
    response.push_str("Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD\r\n");
    response.push_str(&format!("Access-Control-Allow-Headers: {allow_headers}\r\n"));
    response.push_str("Access-Control-Max-Age: 600\r\n");
    response.push_str("Content-Length: 0\r\nConnection: close\r\n\r\n");
    stream
        .write_all(response.as_bytes())
        .and_then(|_| stream.flush())
        .map_err(|error| error.to_string())
}

fn write_simple(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    body: &[u8],
    origin: &str,
) -> Result<(), String> {
    let mut response = format!(
        "HTTP/1.1 {status} Error\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\n",
        body.len()
    );
    response.push_str(&cors_headers(origin));
    response.push_str("Connection: close\r\n\r\n");
    stream
        .write_all(response.as_bytes())
        .and_then(|_| stream.write_all(body))
        .and_then(|_| stream.flush())
        .map_err(|error| error.to_string())
}

fn cors_headers(origin: &str) -> String {
    if !allowed_origin(origin) {
        return String::new();
    }
    format!(
        "Access-Control-Allow-Origin: {origin}\r\nAccess-Control-Allow-Credentials: true\r\nVary: Origin\r\n"
    )
}

fn allowed_origin(origin: &str) -> bool {
    matches!(
        origin,
        "http://tauri.localhost" | "https://tauri.localhost" | "tauri://localhost"
    ) || origin == "http://127.0.0.1"
        || origin == "http://localhost"
        || origin.starts_with("http://127.0.0.1:")
        || origin.starts_with("http://localhost:")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn api_paths_only() {
        assert!(api_path("/api/fonts"));
        assert!(api_path("/api/auth/login?x=1"));
        assert!(!api_path("/"));
        assert!(!api_path("/api/../secret"));
        assert!(!api_path("/api-platform"));
    }

    #[test]
    fn desktop_origins_are_allowed() {
        assert!(allowed_origin("http://tauri.localhost"));
        assert!(allowed_origin("http://127.0.0.1:5173"));
        assert!(!allowed_origin("https://example.com"));
    }

    #[test]
    fn proxy_forwards_fonts_with_cors() {
        let port = start().expect("proxy");
        thread::sleep(Duration::from_millis(50));
        let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("connect proxy");
        stream
            .set_read_timeout(Some(Duration::from_secs(20)))
            .unwrap();
        let request = format!(
            "GET /api/fonts HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://tauri.localhost\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(request.as_bytes()).unwrap();
        let mut raw = Vec::new();
        stream.read_to_end(&mut raw).unwrap();
        let text = String::from_utf8_lossy(&raw);
        assert!(text.starts_with("HTTP/1.1 200"), "{text}");
        assert!(
            text.to_ascii_lowercase()
                .contains("access-control-allow-origin: http://tauri.localhost"),
            "{text}"
        );
        assert!(text.contains("\"fonts\""), "{text}");
    }

    #[test]
    fn proxy_forwards_login_post() {
        let port = start().expect("proxy");
        thread::sleep(Duration::from_millis(50));
        let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("connect proxy");
        stream
            .set_read_timeout(Some(Duration::from_secs(20)))
            .unwrap();
        let body = br#"{"username":"nobody","password":"wrong-password"}"#;
        let request = format!(
            "POST /api/auth/login HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://tauri.localhost\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        stream.write_all(request.as_bytes()).unwrap();
        stream.write_all(body).unwrap();
        let mut raw = Vec::new();
        stream.read_to_end(&mut raw).unwrap();
        let text = String::from_utf8_lossy(&raw);
        assert!(
            text.starts_with("HTTP/1.1 401") || text.starts_with("HTTP/1.1 422"),
            "{text}"
        );
        assert!(
            text.to_ascii_lowercase()
                .contains("access-control-allow-origin: http://tauri.localhost"),
            "{text}"
        );
    }

    #[test]
    fn proxy_answers_login_preflight() {
        let port = start().expect("proxy");
        thread::sleep(Duration::from_millis(50));
        let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("connect proxy");
        stream
            .set_read_timeout(Some(Duration::from_secs(10)))
            .unwrap();
        let request = format!(
            "OPTIONS /api/auth/login HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://tauri.localhost\r\nAccess-Control-Request-Method: POST\r\nAccess-Control-Request-Headers: authorization,content-type\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(request.as_bytes()).unwrap();
        let mut raw = Vec::new();
        stream.read_to_end(&mut raw).unwrap();
        let text = String::from_utf8_lossy(&raw);
        assert!(text.starts_with("HTTP/1.1 204"), "{text}");
        assert!(
            text.to_ascii_lowercase()
                .contains("access-control-allow-origin: http://tauri.localhost"),
            "{text}"
        );
    }
}
