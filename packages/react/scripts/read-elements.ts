// Reads which elements the components declare, and the names of their properties and events, from
// the declarations Stencil writes (packages/components/src/components.d.ts). Their types are not
// copied: a wrapper takes them from `JSX.<Element>` of @identgineer/components, so only the names
// that the wrapper has to treat differently at run time are listed here.
import ts from "typescript";

export interface ElementEvent {
  /** The wrapper's prop, `onIdgChange`. */
  readonly handler: string;
  /** The event the element dispatches, `idgChange`. */
  readonly event: string;
}

export interface ElementDeclaration {
  readonly tag: string;
  /** The name of the element's JSX interface, which is also the name of its wrapper: `IdgInput`. */
  readonly name: string;
  /** Members that the element has as properties: those of `Components.<Name>` too. */
  readonly properties: readonly string[];
  /**
   * Members that only `LocalJSX.<Name>` has: Stencil adds them as HTML attributes (`form`, and `name`
   * of the button). The element has no property to set for them, or one that does nothing (`el.form`
   * is the form the element is in, and setting it associates nothing), so they are set as attributes.
   */
  readonly attributes: readonly string[];
  readonly events: readonly ElementEvent[];
}

// A property with one of these names would collide with what React gives every component.
const RESERVED_PROPERTIES = ["children", "className", "class", "key", "ref", "style"];
const EVENT_HANDLER = /^on[A-Z]/;

function memberName(member: ts.TypeElement): string | undefined {
  const name = member.name;
  if (name === undefined) return undefined;
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined;
}

function namespaceInterfaces(source: ts.SourceFile, namespaceName: string) {
  const interfaces = new Map<string, ts.InterfaceDeclaration>();
  for (const statement of source.statements) {
    if (!ts.isModuleDeclaration(statement) || statement.name.text !== namespaceName) continue;
    if (statement.body === undefined || !ts.isModuleBlock(statement.body)) continue;
    for (const inner of statement.body.statements) {
      if (ts.isInterfaceDeclaration(inner)) interfaces.set(inner.name.text, inner);
    }
  }
  return interfaces;
}

function tagNameMap(source: ts.SourceFile): Map<string, string> {
  const tags = new Map<string, string>();
  const visit = (node: ts.Node): void => {
    if (ts.isInterfaceDeclaration(node) && node.name.text === "HTMLElementTagNameMap") {
      for (const member of node.members) {
        const tag = memberName(member);
        if (tag !== undefined && ts.isPropertySignature(member) && member.type !== undefined) {
          tags.set(tag, member.type.getText(source));
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return tags;
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function describe(
  tag: string,
  name: string,
  declaration: ts.InterfaceDeclaration,
  elementProperties: ReadonlySet<string>,
) {
  const properties: string[] = [];
  const attributes: string[] = [];
  const events: ElementEvent[] = [];
  for (const member of declaration.members) {
    const memberText = memberName(member);
    if (memberText === undefined) continue;
    if (EVENT_HANDLER.test(memberText)) {
      events.push({ handler: memberText, event: lowerFirst(memberText.slice(2)) });
    } else if (RESERVED_PROPERTIES.includes(memberText)) {
      throw new Error(
        `<${tag}> declares the property "${memberText}", which a React wrapper cannot take: React uses that name`,
      );
    } else if (elementProperties.has(memberText)) {
      properties.push(memberText);
    } else {
      attributes.push(memberText);
    }
  }
  return { tag, name, properties, attributes, events };
}

/** Every element of the declaration file, ordered by tag. */
export function readElements(declarations: string): ElementDeclaration[] {
  const source = ts.createSourceFile("components.d.ts", declarations, ts.ScriptTarget.Latest, true);
  const interfaces = namespaceInterfaces(source, "LocalJSX");
  const components = namespaceInterfaces(source, "Components");
  const elements = [...tagNameMap(source)].map(([tag, elementType]) => {
    const name = elementType.replace(/^HTML/, "").replace(/Element$/, "");
    const declaration = interfaces.get(name);
    if (declaration === undefined) {
      throw new Error(`<${tag}> has no JSX interface ${name} in LocalJSX`);
    }
    const element = components.get(name);
    if (element === undefined) throw new Error(`<${tag}> has no interface ${name} in Components`);
    return describe(
      tag,
      name,
      declaration,
      new Set(element.members.map(memberName).filter((member) => member !== undefined)),
    );
  });
  if (elements.length === 0) throw new Error("the declarations hold no elements");
  return elements.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
}
