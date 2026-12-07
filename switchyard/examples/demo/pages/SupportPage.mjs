// Page object for site/support.html (what the crawler would generate).
export class SupportPage {
  constructor(page) {
    this.page = page;
  }
  goto(url) {
    return this.page.goto(url);
  }
  async fill(name, email, message) {
    await this.page.getByLabel("Your name").fill(name);
    await this.page.getByLabel("Email").fill(email);
    await this.page.getByLabel("What do you need?").fill(message);
  }
  send() {
    return this.page.getByRole("button", { name: "Send request" }).click();
  }
  async readReference() {
    await this.page.getByRole("status").waitFor();
    return (await this.page.locator("#ref").textContent()).trim();
  }
}
