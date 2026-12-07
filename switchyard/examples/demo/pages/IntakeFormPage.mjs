// A page object of the kind the crawler generates: locators by role and label,
// one action per method, no assertions. Switchyard cars call these methods
// inside ctx.step() so each action becomes a reported sub-process.
export class IntakeFormPage {
  /** @param {import('playwright').Page} page */
  constructor(page) {
    this.page = page;
    this.name = page.getByLabel("Applicant name");
    this.email = page.getByLabel("Email");
    this.documentType = page.getByLabel("Document type");
    this.document = page.getByLabel("Document", { exact: true });
    this.existingReference = page.getByLabel("Existing reference");
    this.supplementType = page.getByLabel("Supplement type");
    this.simulate = page.getByLabel("Simulate");
    this.submitButton = page.getByRole("button", { name: "Submit document" });
    this.confirmation = page.getByRole("status");
    this.error = page.getByRole("alert");
    this.reference = page.getByTestId("reference");
  }

  async goto(url) {
    await this.page.goto(url);
  }

  async fillApplicant(name, email) {
    await this.name.fill(name);
    await this.email.fill(email);
  }

  async chooseDocumentType(type) {
    await this.documentType.selectOption(type);
  }

  async attachDocument(file) {
    await this.document.setInputFiles(file);
  }

  async addSupplement(reference, type) {
    await this.existingReference.fill(reference);
    await this.supplementType.selectOption(type);
  }

  async setSimulation(scenario) {
    await this.simulate.selectOption(scenario);
  }

  async submit() {
    await this.submitButton.click();
  }

  /** Waits for either outcome; returns { reference } or { error }. */
  async readOutcome() {
    await this.confirmation.or(this.error).waitFor({ timeout: 10_000 });
    if (await this.error.isVisible()) return { error: (await this.error.textContent())?.trim() };
    return { reference: (await this.reference.textContent())?.trim() };
  }
}
