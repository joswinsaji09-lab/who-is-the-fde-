# End-to-end test with 3 real browser windows (2 desktop + 1 phone) against a running server.
# pip install playwright && playwright install chromium   (or point CHROME to an installed Chrome)
import asyncio, os, sys, json
from playwright.async_api import async_playwright

URL = os.environ.get('SERVER', 'http://localhost:3000')
OUT = os.environ.get('SHOTS', 'shots')
os.makedirs(OUT, exist_ok=True)
results = []
def check(c, msg):
    results.append((c, msg)); print(('  ✔ ' if c else '  ✘ ') + msg)

async def main():
    async with async_playwright() as p:
        args = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
        exe = os.environ.get('CHROME')
        browser = await p.chromium.launch(executable_path=exe, args=args) if exe else await p.chromium.launch(args=args)
        desk = dict(viewport={'width': 1280, 'height': 760})
        ctxA = await browser.new_context(**desk)
        ctxB = await browser.new_context(**desk)
        ctxC = await browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
        A, B, C = await ctxA.new_page(), await ctxB.new_page(), await ctxC.new_page()
        errors = []
        for name, pg in (('A', A), ('B', B), ('C', C)):
            pg.on('pageerror', lambda e, n=name: errors.append(f'{n}: {e}'))
            pg.on('console', lambda m, n=name: errors.append(f'{n} console: {m.text}') if m.type == 'error' and 'fonts.g' not in m.text and 'ERR_TUNNEL' not in m.text else None)

        await A.goto(URL + '/?debug=1'); await A.wait_for_selector('#btn-create')
        await A.screenshot(path=f'{OUT}/01_welcome.png')
        await A.click('#btn-create'); await A.fill('#inp-name', 'Aleena')
        await A.wait_for_timeout(500); await A.screenshot(path=f'{OUT}/02_setup.png')
        await A.click('#btn-setup-go'); await A.wait_for_selector('#screen-lobby.active')
        code = (await A.text_content('#lobby-code')).strip()
        check(len(code) == 4, f'room created with code {code}')

        for pg, nm in ((B, 'Joswin'), (C, 'Priya')):
            await pg.goto(f'{URL}/?room={code}&debug=1'); await pg.wait_for_selector('#screen-setup.active')
            await pg.fill('#inp-name', nm); await pg.click('#btn-setup-go'); await pg.wait_for_selector('#screen-lobby.active')
        await A.wait_for_function("document.querySelectorAll('#lobby-players li:not(.empty)').length === 3")
        check(True, 'host lobby lists all 3 players (joined by link/QR code)')
        check(await A.evaluate("!!document.querySelector('#lobby-qr').src.startsWith('data:image')"), 'QR code shown in lobby')
        check(await B.is_hidden('#btn-start'), 'non-host has no Start button')
        await A.screenshot(path=f'{OUT}/03_lobby.png')
        await C.screenshot(path=f'{OUT}/03b_lobby_mobile.png')

        await A.click('#btn-start')
        for pg in (A, B, C):
            await pg.wait_for_selector('#hud:not(.hidden)', timeout=20000)
        check(True, 'game started on all 3 browsers')
        await A.wait_for_timeout(300)
        await A.wait_for_timeout(1500)
        await A.screenshot(path=f'{OUT}/04_game_start.png')
        await C.screenshot(path=f'{OUT}/05_mobile_game.png')
        check(await C.is_visible('#joystick') and await C.is_visible('#btn-interact'), 'phone shows joystick + USE button')
        check(await A.is_hidden('#joystick'), 'desktop hides touch controls')

        idA = await A.evaluate('fdeDebug.S.me')
        # --- movement sync: hold W on A
        before = await A.evaluate('[fdeDebug.G.me.mesh.position.x, fdeDebug.G.me.mesh.position.z]')
        await A.click('#game-root canvas', position={'x': 640, 'y': 600})
        f0 = await A.evaluate('fdeDebug.G.frames'); await A.wait_for_timeout(2000); f1 = await A.evaluate('fdeDebug.G.frames')
        print(f'    (test machine renders ~{(f1-f0)/2:.0f} FPS per window with software WebGL)')
        await A.keyboard.down('w'); await A.wait_for_timeout(2500); await A.keyboard.up('w')
        await A.wait_for_timeout(600)
        after = await A.evaluate('[fdeDebug.G.me.mesh.position.x, fdeDebug.G.me.mesh.position.z]')
        seen = await B.evaluate(f"(() => {{ const p = fdeDebug.S.players.get('{idA}'); return [p.mesh.position.x, p.mesh.position.z]; }})()")
        check(after[1] < before[1] - 2, f'W key moves the player forward ({before[1]:.1f} → {after[1]:.1f})')
        check(abs(seen[0]-after[0]) < 0.3 and abs(seen[1]-after[1]) < 0.3, "player B's window shows A at the same position")
        # --- collision: walk into the reception counter from the lobby? walk north into wall
        await A.evaluate('fdeDebug.teleport(-20, -6)')
        await A.keyboard.down('d'); await A.wait_for_timeout(4000); await A.keyboard.up('d')
        x = await A.evaluate('fdeDebug.G.me.mesh.position.x')
        check(x < -10.2, f'walls block movement (stopped at x={x:.2f}, wall at -10)')
        await A.evaluate('fdeDebug.teleport(0, 12); fdeDebug.G.yaw = 0')
        await A.keyboard.down('w'); await A.wait_for_timeout(4000); await A.keyboard.up('w')
        z = await A.evaluate('fdeDebug.G.me.mesh.position.z')
        check(z < 7, f'door gaps let players through (z={z:.1f})')

        # --- Mission 1 in A
        await A.evaluate('fdeDebug.teleport(-20, -13.5)'); await A.wait_for_timeout(300)
        await A.screenshot(path=f'{OUT}/06_meeting_room.png')
        await A.keyboard.press('e'); await A.wait_for_selector('#task-overlay:not(.hidden)')
        await A.screenshot(path=f'{OUT}/07_mission1.png')
        for t in ['Customer data is not syncing', 'The AI system gives incorrect results', 'The company dashboard is unavailable']:
            await A.click(f'.opt:has-text("{t}")')
        await A.click('#task-submit')
        await B.wait_for_function("fdeDebug.S.missions[1].done")
        check(True, 'mission 1 done in A → shows done in B')
        check(await C.evaluate("fdeDebug.S.missions[1].by") == 'Aleena', 'C sees who solved it')

        # --- Mission 2 in B (wrong first, then right)
        await B.evaluate('fdeDebug.teleport(0, -15)'); await B.wait_for_timeout(300)
        await B.keyboard.press('e'); await B.wait_for_selector('#task-overlay:not(.hidden)')
        t0 = await A.evaluate('fdeDebug.timeLeft()')
        await B.click('#task-submit'); await B.wait_for_timeout(500)
        t1 = await A.evaluate('fdeDebug.timeLeft()')
        check(t0 - t1 >= 4, f'wrong answer: timer on A drops by 5s ({t0}→{t1})')
        cells = await B.query_selector_all('.data-table td')
        for idx in [1*5+2, 3*5+4, 4*5+3]: await cells[idx].click()
        await B.screenshot(path=f'{OUT}/08_mission2.png')
        await B.click('#task-submit'); await A.wait_for_function('fdeDebug.S.missions[2].done')
        check(True, 'mission 2 synced')

        # --- Mission 3 on phone C
        await C.evaluate('fdeDebug.teleport(20, -15)'); await C.wait_for_timeout(300)
        await C.tap('#btn-interact', force=True); await C.wait_for_selector('#task-overlay:not(.hidden)')
        await C.tap('.pred:has-text("🍋")'); await C.tap('.opt:has-text("lemons")')
        await C.screenshot(path=f'{OUT}/09_mission3_mobile.png')
        await C.tap('#task-submit'); await A.wait_for_function('fdeDebug.S.missions[3].done')
        check(True, 'mission 3 solved on the phone and synced')

        # --- Mission 4 drag and drop on A
        await A.evaluate('fdeDebug.teleport(-20, 17)'); await A.wait_for_timeout(300)
        await A.keyboard.press('e'); await A.wait_for_selector('.piece')
        for i, pid in enumerate(['database', 'api', 'ai', 'dashboard']):
            src = await A.query_selector(f'.piece[data-id="{pid}"]')
            dst = (await A.query_selector_all('.slot'))[i]
            sb, db = await src.bounding_box(), await dst.bounding_box()
            await A.mouse.move(sb['x'] + sb['width']/2, sb['y'] + sb['height']/2); await A.mouse.down()
            await A.mouse.move(sb['x'] + 30, sb['y'] + 30, steps=4)
            await A.mouse.move(db['x'] + db['width']/2, db['y'] + db['height']/2, steps=8); await A.mouse.up()
        await A.screenshot(path=f'{OUT}/10_mission4.png')
        await A.click('#task-submit'); await B.wait_for_function('fdeDebug.S.missions[4].done')
        await A.wait_for_timeout(300); await A.screenshot(path=f'{OUT}/10b_mission4_success.png')
        check(True, 'mission 4 drag-and-drop works and synced')

        # --- Mission 5 on B
        await B.evaluate('fdeDebug.teleport(20, 18)'); await B.wait_for_timeout(300)
        await B.keyboard.press('e'); await B.wait_for_selector('#task-overlay:not(.hidden)')
        await B.screenshot(path=f'{OUT}/11_mission5.png')
        await B.click('.opt:has-text("clear old log")'); await B.click('#task-submit')
        await C.wait_for_function('fdeDebug.S.missions[5].done')
        check(await A.evaluate('fdeDebug.G.world.commandDoor.open'), 'Command Centre door opens for everyone')

        # walk A through the door into the Command Centre
        await A.wait_for_timeout(1600)
        await A.evaluate('fdeDebug.teleport(27, 2); fdeDebug.G.yaw = -Math.PI/2')
        await A.keyboard.down('w'); await A.wait_for_timeout(4000); await A.keyboard.up('w')
        ax = await A.evaluate('fdeDebug.G.me.mesh.position.x')
        check(ax > 31, f'player can walk into the Command Centre once unlocked (x={ax:.1f})')

        # --- final: A opens console while C is outside
        await A.evaluate('fdeDebug.teleport(42, 3.8)'); await B.evaluate('fdeDebug.teleport(40, 9)')
        await A.wait_for_timeout(400)
        await A.keyboard.press('e'); await A.wait_for_selector('.deploy-btn')
        await A.wait_for_timeout(500)
        check(await A.is_disabled('.deploy-btn'), 'DEPLOY disabled while a player is outside')
        await A.screenshot(path=f'{OUT}/12_deploy_waiting.png')
        await C.evaluate('fdeDebug.teleport(38, 6)'); await A.wait_for_timeout(2500)
        print('    presence on A:', await A.evaluate("JSON.stringify([...fdeDebug.S.players.values()].map(p=>[p.name,p.room,p.target.x,p.target.z]))"))
        check(await A.is_enabled('.deploy-btn'), 'DEPLOY enabled once all 3 are inside')
        await B.screenshot(path=f'{OUT}/13_command_centre.png')
        await A.screenshot(path=f'{OUT}/12b_deploy_ready.png')
        print('    deploy btn:', await A.evaluate("(() => { const b = document.querySelector('.deploy-btn'); const r = b.getBoundingClientRect(); return JSON.stringify([r.x, r.y, r.width, r.height, getComputedStyle(b).visibility, document.querySelector('#task-overlay').className]); })()"))
        await A.click('.deploy-btn', force=True)
        for pg in (A, B, C): await pg.wait_for_selector('#result-overlay:not(.hidden)')
        check('SUCCESSFUL' in await B.text_content('#result-title'), 'all players see MISSION SUCCESSFUL')
        await A.wait_for_timeout(800)
        await A.screenshot(path=f'{OUT}/14_success.png'); await C.screenshot(path=f'{OUT}/15_success_mobile.png')

        # --- play again
        await A.click('#btn-again')
        for pg in (A, B, C): await pg.wait_for_selector('#screen-lobby.active')
        check(True, 'Play Again returns everyone to the lobby')

        check(not errors, 'no JavaScript errors' + ('' if not errors else ': ' + '; '.join(errors[:5])))
        await browser.close()
    bad = [m for c, m in results if not c]
    print(f"\n{len(results)-len(bad)} passed, {len(bad)} failed")
    sys.exit(1 if bad else 0)

asyncio.run(main())
