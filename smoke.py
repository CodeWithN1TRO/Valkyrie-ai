from pathlib import Path
from shutil import which
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=which('google-chrome'))
    page = browser.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(Path('VALKYRIE.html').resolve().as_uri())
    assert page.locator("#nodes button").count() == 5
    page.click("[data-service=database]")
    assert page.inner_text("#serviceName") == "Database"
    page.fill("#query", "payment route")
    assert "PY-01" in page.inner_text("#sources")
    page.fill("#query", "zznonexistent")
    assert "No match" in page.inner_text("#sources")
    page.fill("#query", "")
    for i in range(5):
        page.select_option('#scenario', str(i))
        page.click('#launch',timeout=2000)
        if i == 4:
            assert page.inner_text('#status') == 'Escalated'
            assert page.locator('#nodes [data-health=Fault]').count() == 2
            assert page.locator('#nodes [data-health=Impacted]').count() == 1
            assert page.is_visible('#paired')
            assert page.locator('#pairs .good').count() == 1
            page.locator('#traffic').press('End')
            assert page.locator('#pairs .good').count() == 0
            break
        assert page.is_disabled('#launch')
        page.click('#yes',timeout=2000)
        assert page.inner_text('#status') == 'Recovered'
        assert page.locator('#nodes [data-health=Normal]').count() == 5
        page.select_option('#phase','before')
        assert page.locator('#nodes [data-health=Fault]').count() == 1
    page.set_viewport_size({'width':375,'height':800})
    page.select_option('#scenario','1')
    page.click('#launch')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert "1 recovered" in page.inner_text("#recall")
    page.click("[data-service=cache]")
    assert page.inner_text("#serviceName") == "Cache"
    page.check('#drift')
    page.click('#yes')
    assert page.inner_text('#status') == 'Rolled back'
    page.click('#launch')
    assert '1 rolled back' in page.inner_text('#recall')
    page.click('#no')
    assert page.inner_text('#status') == 'Declined'
    page.reload()
    assert page.locator('#history div').count() == 7
    with page.expect_download() as download:
        page.click('#exportLog')
    assert download.value.suggested_filename == 'valkyrie-runs.json'
    assert not errors, errors
    browser.close()
    print('Browser checks passed')
