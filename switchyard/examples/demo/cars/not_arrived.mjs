// "The handoff is not there yet." The engine matches this by name, so a car
// module needs no import from Switchyard (in a package install you can also
// import { NotArrived } from "switchyard").
export class NotArrived extends Error {
  constructor(message) {
    super(message);
    this.name = "NotArrived";
  }
}
