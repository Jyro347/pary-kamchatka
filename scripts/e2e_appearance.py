import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from e2e_realtime import BASE_WEB, SCREENSHOTS_DIR, _cleanup_e2e_users, _create_e2e_users


def main() -> None:
    SCREENSHOTS_DIR.mkdir(parents=True, exist_ok=True)
    users = _create_e2e_users()
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=os.environ.get("PARY_E2E_CHROMIUM"))
            context = browser.new_context(
                viewport={"width": 390, "height": 844}, color_scheme="dark", reduced_motion="reduce"
            )
            context.add_cookies([{
                "name": "pary_session", "value": users["st1_token"], "domain": "localhost",
                "path": "/", "httpOnly": True, "sameSite": "Lax",
            }])
            context.add_init_script(
                f"localStorage.setItem('pary:update:cat-and-design:v1:{users['st1_id']}', 'seen')"
            )
            page = context.new_page()
            errors: list[str] = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" and "hydration" in msg.text.lower() else None)
            page.goto(f"{BASE_WEB}/?date=2026-11-23")
            profile = page.locator(".bottom-nav").get_by_role("button", name="Профиль")
            schedule = page.locator(".bottom-nav").get_by_role("button", name="Расписание")
            html = page.locator("html")
            expect(html).to_have_attribute("data-color-mode", "dark")
            expect(html).to_have_attribute("data-visual-style", "glass")
            for style, label in (("classic", "Обычный"), ("glass", "Зеркальный")):
                for mode, mode_label in (("dark", "Тёмная"), ("light", "Светлая")):
                    profile.click()
                    settings = page.locator(".appearance-settings")
                    settings.get_by_role("button", name=label, exact=True).click()
                    settings.get_by_role("button", name=mode_label, exact=True).click()
                    expect(html).to_have_attribute("data-color-mode", mode)
                    expect(html).to_have_attribute("data-visual-style", style)
                    if style == "glass" and mode == "light":
                        settings.screenshot(path=Path(SCREENSHOTS_DIR) / "appearance-settings.png")
                    schedule.click()
                    expect(page.locator(".lesson-card:visible").first).to_be_visible()
                    page.evaluate("window.scrollTo(0, 0)")
                    page.screenshot(path=Path(SCREENSHOTS_DIR) / f"theme-{style}-{mode}.png", animations="disabled")
                    for width in (320, 360, 375, 390, 430, 768, 1024, 1440):
                        page.set_viewport_size({"width": width, "height": 844})
                        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (style, mode, width)
                    page.set_viewport_size({"width": 390, "height": 844})
            page.reload()
            expect(html).to_have_attribute("data-color-mode", "light")
            expect(html).to_have_attribute("data-visual-style", "glass")
            profile.click()
            page.locator(".appearance-settings").get_by_role("button", name="Системная").click()
            expect(html).to_have_attribute("data-color-mode", "dark")
            page.emulate_media(color_scheme="light")
            expect(html).to_have_attribute("data-color-mode", "light")
            offline_page = context.new_page()
            offline_page.emulate_media(color_scheme="light")
            offline_page.goto(f"{BASE_WEB}/offline.html")
            expect(offline_page.locator("html")).to_have_attribute("data-color-mode", "light")
            assert not errors, errors
            browser.close()
            print("Appearance E2E passed: 4 combinations, 8 widths, persistence, OS change, offline shell and no hydration errors.")
    finally:
        _cleanup_e2e_users(users)


if __name__ == "__main__":
    main()
