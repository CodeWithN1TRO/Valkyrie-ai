from pathlib import Path
root = Path(__file__).resolve().parent
html = (root/'index.html').read_text(encoding='utf8')
engine = (root/'engine.js').read_text(encoding='utf8')
(root/'VALKYRIE.html').write_text(html.replace('<script src="engine.js"></script>', '<script>'+engine+'</script>'), encoding='utf8')
