"""Generate an offline copy without a bundler or web server."""
from pathlib import Path

root = Path(__file__).resolve().parent
html = (root / "index.html").read_text(encoding="utf8")
for script in ("engine.js", "knowledge.js", "vectors.js", "forecast.js", "investigation.js", "map.js", "panels.js", "assistant.js", "app.js"):
    source = (root / script).read_text(encoding="utf8")
    html = html.replace(f'<script src="{script}"></script>', f"<script>{source}</script>")
css = (root / "style.css").read_text(encoding="utf8")
html = html.replace('<link rel="stylesheet" href="style.css">', f"<style>{css}</style>")
(root / "VALKYRIE.html").write_text(html, encoding="utf8")
