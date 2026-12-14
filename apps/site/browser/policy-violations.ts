import type { ConsoleMessage, Page } from "@playwright/test";

/** A refusal a page's policy reported: the directive that refused, and what it refused. */
export interface PolicyViolation {
  readonly directive: string;
  readonly blocked: string;
  readonly document: string;
}

const BINDING = "idgPolicyViolation";

/**
 * Every refusal of a policy, in the page and in each of its frames, as the browser reports it with
 * a `securitypolicyviolation` event, in the order reported. The list fills as the page runs.
 */
export async function watchPolicyViolations(
  page: Page,
  onViolation: (violation: PolicyViolation) => void = () => undefined,
): Promise<PolicyViolation[]> {
  const seen: PolicyViolation[] = [];
  await page.exposeBinding(BINDING, (_source, violation: PolicyViolation) => {
    seen.push(violation);
    onViolation(violation);
  });
  await page.addInitScript((binding) => {
    document.addEventListener(
      "securitypolicyviolation",
      (event) => {
        const report = (window as unknown as Record<string, (violation: object) => void>)[binding];
        report?.({
          directive: event.effectiveDirective,
          blocked: event.blockedURI,
          document: event.documentURI,
        });
      },
      true,
    );
  }, BINDING);
  return seen;
}

/**
 * Lists each policy violation of the page in `problems` as it is reported: every browser test fails
 * on one, whether or not the browser also logs it (`fixtures.ts`, and the suites that allow one
 * console note of their own).
 */
export async function listPolicyViolations(page: Page, problems: string[]): Promise<void> {
  await watchPolicyViolations(page, ({ directive, blocked, document }) => {
    problems.push(`policy violation: ${directive} ${blocked} in ${document}`);
  });
}

/** Whether a console message is a browser's note of a refusal by a content or Trusted Types policy. */
export function isPolicyMessage(message: ConsoleMessage): boolean {
  return /Content Security Policy|Trusted Type/i.test(message.text());
}
