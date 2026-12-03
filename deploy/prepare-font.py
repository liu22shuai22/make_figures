"""Extract the Simplified Chinese face so TTC's default Japanese face is not used."""
from pathlib import Path
from fontTools.ttLib import TTCollection

source = Path('/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc')
target = source.with_name('NotoSerifCJKsc-Regular.otf')
collection = TTCollection(source)
try:
    for font in collection.fonts:
        names = {record.toUnicode() for record in font['name'].names if record.nameID in (1, 16)}
        if 'Noto Serif CJK SC' in names:
            font.save(target)
            print(f'Prepared SC font: {target.name}')
            break
    else:
        raise RuntimeError('Noto Serif CJK collection has no Simplified Chinese face')
finally:
    collection.close()
