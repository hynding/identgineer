import type { ToastHandle, ToastOptions } from "@identgineer/components";
import { toast as showToast } from "@identgineer/components/custom-elements";
import { defineCustomElement as defineToast } from "@identgineer/components/custom-elements/idg-toast";
import { defineCustomElement as defineToastRegion } from "@identgineer/components/custom-elements/idg-toast-region";

export type { ToastAction, ToastHandle, ToastOptions } from "@identgineer/components";

/**
 * Shows a toast. The components' own `toast` only creates the elements, so a page that imports the
 * elements one by one, as these wrappers do, has to define them first; this does, once, and then
 * shows the toast. Call it from an event handler or from `afterNextRender`, which run in the browser, not on a server.
 */
export function toast(options: ToastOptions): ToastHandle {
  defineToastRegion();
  defineToast();
  return showToast(options);
}
