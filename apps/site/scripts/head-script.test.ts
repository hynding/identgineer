import { runInNewContext } from "node:vm";
import { consentAskingStatement } from "@identgineer/tracking/consent-bootstrap";
import { bootstrapScript, integrityOf } from "@identgineer/variations/bootstrap-tag";
import { describe, expect, it } from "vitest";
import { CONSENT_ASKING_ATTRIBUTE, SITE_TRACKER_OPTIONS } from "../src/account/site-tracker.ts";
import { HEAD_SCRIPT, headScript, headScriptAttributes } from "./head-script.ts";

describe("the site's head script", () => {
  it("is the variation bootstrap, then the site tracker's reading of whether it will ask for consent, in a build that tracks itself", () => {
    expect(headScript({ tracked: true })).toBe(
      `${bootstrapScript()}${consentAskingStatement({ version: SITE_TRACKER_OPTIONS.consentVersion, attribute: CONSENT_ASKING_ATTRIBUTE })}`,
    );
    expect(CONSENT_ASKING_ATTRIBUTE).toBe("data-idg-consent-asking");
    expect(SITE_TRACKER_OPTIONS.consentVersion).toBe(1);
  });

  it("is the variation bootstrap alone in a build that tracks nothing, which has no consent to ask for", () => {
    expect(headScript({ tracked: false })).toBe(bootstrapScript());
  });

  it("is served from the site at /assets/bootstrap.js, checked by the integrity of exactly that text", () => {
    expect(HEAD_SCRIPT).toBe("assets/bootstrap.js");
    for (const tracked of [true, false]) {
      expect(headScriptAttributes({ tracked })).toEqual({
        src: "/assets/bootstrap.js",
        integrity: integrityOf(headScript({ tracked })),
      });
    }
    expect(headScriptAttributes({ tracked: true }).integrity).not.toBe(
      headScriptAttributes({ tracked: false }).integrity,
    );
  });

  it("marks the root of a visitor who has not chosen, and applies the saved variations, in one run", () => {
    const attributes = new Map<string, string>();
    const context: Record<string, unknown> = {
      navigator: {},
      location: { search: "?idg-scheme=dark" },
      URLSearchParams,
      localStorage: { getItem: () => null },
      document: {
        documentElement: {
          setAttribute: (name: string, value: string) => attributes.set(name, value),
          removeAttribute: (name: string) => attributes.delete(name),
        },
      },
    };
    context.window = context;
    runInNewContext(headScript({ tracked: true }), context);
    expect(attributes.get(CONSENT_ASKING_ATTRIBUTE)).toBe("");
    expect(attributes.get("data-scheme")).toBe("dark");
  });
});
