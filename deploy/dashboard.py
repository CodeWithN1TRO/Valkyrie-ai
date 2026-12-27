"""Check the container dashboard using the runner's local, temporary session."""
from shutil import which
from subprocess import check_output

from playwright.sync_api import sync_playwright, expect

link = check_output(
    ["docker", "compose", "exec", "-T", "lab", "cat", ".valkyrie/operator-url"], text=True
).strip()
assert link.startswith("http://127.0.0.1:8787/#")
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=which("google-chrome"))
    page = browser.new_page(viewport={"width": 390, "height": 844})
    page.goto(link)
    expect(page.locator("#runtime")).to_be_visible()
    expect(page.locator("#freshness")).to_contain_text("Live")
    expect(page.locator("#ram")).to_contain_text("MiB")
    assert "#" not in page.url
    page.click("#pause")
    expect(page.locator("#freshness")).to_have_text("Paused")
    page.click("#pause")
    expect(page.locator("#freshness")).to_contain_text("Live")
    page.click("#launch")
    expect(page.locator("#status")).to_have_text("Review")
    page.reload()
    expect(page.locator("[data-service=workers]")).to_have_attribute("data-health","Fault")
    page.click("[data-service=payments]")
    expect(page.locator("#sources")).to_contain_text("PY-01")
    page.click("#no")
    expect(page.locator("#status")).to_have_text("Declined")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    browser.close()
    print("Container dashboard and session refresh passed")
