// What an Angular project writes against the directives, for the gate's consumer project to compile
// against the tarballs with Angular's compiler and strict templates: an element typed as itself, an
// event typed by its detail, a string property and a boolean one, form controls, and what a directive
// must refuse. A line that stops being an error fails the gate too (`@ts-expect-error`, and
// `@ng-expect-error` before a line of a template).

export const ANGULAR_USAGE = `
import { ChangeDetectionStrategy, Component, signal, viewChild } from "@angular/core";
import { FormControl, FormsModule, ReactiveFormsModule } from "@angular/forms";
import {
  IdgButton,
  IdgCheckbox,
  IdgDialog,
  IdgInput,
  IdgTabs,
  IdgTab,
  IdgToastRegion,
  toast,
  type BooleanInput,
  type ElementEvent,
} from "@identgineer/angular";
import { IdgValueAccessor } from "@identgineer/angular/forms";
import type { JSX } from "@identgineer/components";

@Component({
  selector: "app-usage",
  imports: [
    FormsModule,
    ReactiveFormsModule,
    IdgButton,
    IdgCheckbox,
    IdgDialog,
    IdgInput,
    IdgTabs,
    IdgTab,
    IdgToastRegion,
    IdgValueAccessor,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: \`
    <form id="profile"></form>
    <idg-input
      accessibleLabel="Name"
      spellcheck="false"
      autocapitalize="none"
      form="profile"
      [disabled]="false"
      [value]="name()"
      (idgInput)="name.set($event.detail.value)"
      (idgChange)="committed($event)"
    ></idg-input>
    <idg-input accessibleLabel="Email" [(ngModel)]="email"></idg-input>
    <idg-checkbox [formControl]="agree">I agree</idg-checkbox>
    <idg-tabs [formControl]="tab"><idg-tab value="a">A</idg-tab></idg-tabs>
    <idg-button disabled variant="primary" (click)="show()">Open</idg-button>
    <idg-dialog heading="A dialog" (idgClose)="closed($event.detail)">Hello</idg-dialog>
    <idg-toast-region position="bottom-end"></idg-toast-region>
    <!-- @ng-expect-error TS2322: spellcheck is a string, as the attribute is -->
    <idg-input [spellcheck]="false"></idg-input>
    <!-- @ng-expect-error TS2322: disabled is a boolean -->
    <idg-input [disabled]="'false'"></idg-input>
    <!-- @ng-expect-error NG8002: an element has no input it does not declare -->
    <idg-input [nothing]="1"></idg-input>
    <!-- @ng-expect-error TS2345: an event's detail is typed: the input's value is a string -->
    <idg-input (idgInput)="count($event.detail.value)"></idg-input>
  \`,
})
export class Usage {
  readonly name = signal("");
  readonly email = signal("");
  readonly agree = new FormControl(false, { nonNullable: true });
  readonly tab = new FormControl("a", { nonNullable: true });
  readonly dialog = viewChild.required(IdgDialog);
  readonly input = viewChild.required(IdgInput);

  show(): void {
    void this.dialog().element.showModal();
    const spellcheck: string | undefined = this.input().element.spellcheck;
    void spellcheck;
    // @ts-expect-error the input's element is not the dialog
    const wrong: HTMLIdgDialogElement = this.input().element;
    void wrong;
    toast({ title: "Opened" });
  }

  committed(event: ElementEvent<JSX.IdgInput, "onIdgChange">): void {
    const target: HTMLIdgInputElement = event.target;
    void target;
  }

  closed(detail: unknown): void {
    void detail;
  }

  count(value: number): void {
    void value;
  }
}

const bare: BooleanInput<boolean | undefined> = "";
// @ts-expect-error a boolean input takes the empty text of a bare attribute, and no other text
const text: BooleanInput<boolean | undefined> = "false";
void [bare, text];
`;

// Without the directive of an element among a component's imports, its tag is unknown: no schema
// makes it known, so a template that forgets the import fails to compile.
export const ANGULAR_UNIMPORTED_USAGE = `
import { Component } from "@angular/core";

@Component({
  selector: "app-unimported",
  template: \`
    <!-- @ng-expect-error NG8001: the element's directive is not imported -->
    <idg-input></idg-input>
  \`,
})
export class Unimported {}
`;
