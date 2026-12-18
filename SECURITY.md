# Security Policy

## Reporting a vulnerability

Please report security issues **privately** through GitHub Security Advisories:

[Report a vulnerability](https://github.com/liu22shuai22/make_figures/security/advisories/new)

Do **not** open a public Issue for vulnerabilities that could expose accounts, sessions, API keys, or other secrets.

When reporting, include:

- Affected version or commit (prefer latest `main`)
- Impact and reproduction steps
- Whether credentials or personal data are involved (redact secrets)

Ordinary bugs, UX, and docs feedback still use the [Issue templates](https://github.com/liu22shuai22/make_figures/issues/new/choose). Never paste API keys, login tokens, or channel export files into Issues or Advisories.

## Supported versions

| Version | Supported |
| --- | --- |
| Latest `main` | Yes |
| Older commits / forks | No dedicated security backports |

We aim to acknowledge private reports. Fix timelines are not guaranteed.

## Scope notes

This project accepts user-provided model API credentials and stores account data locally or per deployment. The desktop shell runs that API on `127.0.0.1` and stores accounts, usage, and `llm.local.json` in the OS app-data directory. Reports related to credential handling, session isolation, auth bypass, that local process, its filesystem access, and unsafe deserialization of untrusted specs are in scope. Pure layout/quality issues and model-output correctness are out of scope for this policy.
