from pathlib import Path
from shutil import which
from subprocess import PIPE, Popen
from secrets import token_hex
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=which('google-chrome') or which('chromium'))
    page = browser.new_page()
    # Exercise the browser speech event path without audio or network access.
    page.add_init_script("""
      window.SpeechRecognition = class {
        start(){this.onresult({results:[[{transcript:window.testSpeech}]]});}
        abort(){}
      };
    """)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(Path('VALKYRIE.html').resolve().as_uri())
    expect(page.locator("#agents")).to_be_hidden()
    expect(page.locator("#horizon")).to_contain_text("7m 30s")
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
        if i == 0:
            page.click("#assistant summary")
            page.evaluate("window.testSpeech='approve recovery'")
            page.click("#microphone")
            expect(page.locator("#answer")).to_contain_text("inspect evidence only")
            expect(page.locator("#status")).to_have_text("Review")
            page.evaluate("window.testSpeech='forecast at 5 percent'")
            page.click("#microphone")
            expect(page.locator("#answer")).to_contain_text("6 minutes 10 seconds")
            page.click("#assistant summary")
            expect(page.locator("#horizon")).to_contain_text("6m 10s")
            page.select_option("#basis", "current")
            expect(page.locator("#horizon")).to_have_text("Limit exceeded")
            page.select_option("#basis", "preview")
            page.locator("#growth").press("Home")
            expect(page.locator("#horizon")).to_have_text("Within limits")
            page.locator("#growth").fill("5")
            assert page.is_enabled("#yes")
        if i == 4:
            assert page.inner_text('#status') == 'Escalated'
            assert page.locator('#nodes [data-health=Fault]').count() == 2
            assert page.locator('#nodes [data-health=Impacted]').count() == 1
            assert page.is_visible('#paired')
            assert page.locator('#pairs .good').count() == 1
            page.locator('#traffic').press('End')
            assert page.locator('#pairs .good').count() == 0
            expect(page.locator("#matches details")).to_have_count(2)
            page.fill("#memoryQuery", "card processor")
            expect(page.locator("#matches")).to_contain_text("Payment outage")
            page.fill("#memoryQuery", "unknown")
            expect(page.locator("#matches")).to_contain_text("No matching outcomes")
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
    expect(page.locator("#matches details")).to_have_count(2)
    page.evaluate('scrollTo(0,0)')
    page.screenshot(path="mobile.png")
    page.set_viewport_size({'width':1366,'height':1060})
    page.screenshot(path="desktop.png")
    page.get_by_role("button", name="Rollbacks", exact=True).click()
    expect(page.locator("#matches details")).to_have_count(1)
    expect(page.locator("#matches")).to_contain_text("Rolled back")
    page.click('#no')
    assert page.inner_text('#status') == 'Declined'
    page.reload()
    assert page.locator('#history div').count() == 7
    with page.expect_download() as download:
        page.click('#exportLog')
    assert download.value.suggested_filename == 'valkyrie-runs.json'
    assert not errors, errors
    page.close()

    # A controlled provider holds both specialist calls until the browser
    # reconnects. Never print or capture the temporary operator URL.
    fixture = """
    const {createService}=require('./server');
    const gate=Promise.withResolvers();
    process.stdin.once('data',gate.resolve);
    const {server,token}=createService(':memory:',async()=>{
      await gate.promise;
      throw Error('scripted provider outage');
    });
    server.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+server.address().port+'/#'+token));
    """
    proc = Popen(["node", "-e", fixture], stdout=PIPE, stdin=PIPE, text=True)
    try:
        live = browser.new_page(viewport={"width":390, "height":844})
        live.on("pageerror", lambda e: errors.append(str(e)))
        live.goto(proc.stdout.readline().strip())
        expect(live.locator("#agents")).to_be_visible()
        live.click("#launch")
        running = live.locator('#agentList [data-state="running"]')
        expect(running).to_have_count(2)
        live.reload()
        expect(running).to_have_count(2)
        expect(live.locator("#launch")).to_be_disabled()
        proc.stdin.write("resume\n")
        proc.stdin.flush()
        expect(live.locator("#status")).to_have_text("Review")
        expect(live.locator('#agentList [data-state="fallback"]')).to_have_count(4)
        expect(live.locator('#agentList [data-state="skipped"]')).to_have_count(1)
        assert live.evaluate("document.documentElement.scrollWidth <= innerWidth")
        live.click("#yes")
        expect(live.locator("#status")).to_have_text("Recovered")
        live.fill("#memoryQuery","replicas")
        expect(live.locator("#matches")).to_contain_text("Checkout overload")
        assert not errors, errors
        live.close()
    finally:
        proc.terminate()
        proc.wait(timeout=5)

    # Create temporary accounts outside the checkout. Never capture a populated
    # login form or include the ephemeral credentials in process arguments.
    auth_fixture = """
    const {DatabaseSync}=require('node:sqlite');
    const {users}=require('./accounts');
    const {createService}=require('./server');
    process.stdin.once('data',async chunk=>{
      const filename=process.argv[1],db=new DatabaseSync(filename);
      const accounts=users(db);
      const password=chunk.toString().trim();
      for (const role of ['analyst','operator','viewer'])
        await accounts.set(role,role,password);
      db.close();
      const {server}=createService(filename);
      server.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+server.address().port+'/'));
    });
    """
    with TemporaryDirectory() as directory:
        proc = Popen(["node","-e",auth_fixture,str(Path(directory)/"db")],stdin=PIPE,stdout=PIPE,text=True)
        try:
            password=token_hex(24)
            proc.stdin.write(password+"\n")
            proc.stdin.flush()
            lab=browser.new_page(viewport={"width":390,"height":844})
            lab.on("pageerror",lambda e:errors.append(str(e)))
            lab.goto(proc.stdout.readline().strip())
            expect(lab.locator("#signIn")).to_be_visible()
            expect(lab.locator("main")).to_be_hidden()
            lab.screenshot(path="signin.png")
            for role in ["viewer","analyst","operator"]:
                lab.fill("#username",role)
                lab.fill("#password",password)
                lab.click("#enter")
                expect(lab.locator("#signedIn")).to_contain_text(role)
                if role=="viewer":
                    expect(lab.locator("#launch")).to_be_disabled()
                elif role=="analyst":
                    lab.click("#launch")
                    expect(lab.locator("#status")).to_have_text("Review")
                    expect(lab.locator("#yes")).to_be_hidden()
                else:
                    lab.reload()
                    expect(lab.locator("#attribution")).to_contain_text("Started by analyst")
                    lab.click("#yes")
                    expect(lab.locator("#attribution")).to_contain_text("Decision by operator")
                    lab.click("#assistant summary")
                    lab.fill("#question","What happened?")
                    lab.press("#question","Enter")
                    expect(lab.locator("#answer")).to_contain_text("Recovered")
                    assert lab.evaluate("document.documentElement.scrollWidth <= innerWidth")
                lab.click("#signOut")
                expect(lab.locator("#signIn")).to_be_visible()
            assert not errors,errors
            lab.close()
        finally:
            proc.terminate()
            proc.wait(timeout=5)
    browser.close()
    print('Browser checks passed')
