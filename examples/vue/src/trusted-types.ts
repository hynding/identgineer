interface TrustedTypes {
  createPolicy(name: string, rules: { createHTML(html: string): string }): unknown;
}

// Vue 3.4 knows nothing of Trusted Types and, as the app mounts, empties its container with
// `innerHTML = ""`, which `require-trusted-types-for 'script'` refuses without a policy. A policy
// named `default` is the one the browser applies to such a string, and this one lets through only
// the empty string, so that nothing else is set as markup behind the page's back. Vue 3.5 needs none.
export function allowEmptyMarkupForVue34(vueVersion: string): void {
  if (!vueVersion.startsWith("3.4.")) return;
  const { trustedTypes } = window as unknown as { trustedTypes?: TrustedTypes };
  trustedTypes?.createPolicy("default", {
    createHTML(html) {
      if (html !== "") throw new TypeError("Only the empty string may be set as markup");
      return html;
    },
  });
}
