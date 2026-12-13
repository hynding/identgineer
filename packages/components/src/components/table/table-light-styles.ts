import { createSheet } from "../../utils/light-styles";
import { TABLE_LIGHT_CSS } from "./table-light-css";

let sheet: CSSStyleSheet | undefined;

/** The shared sheet, made on first use, or undefined where constructable stylesheets do not exist. */
export function tableSheet(): CSSStyleSheet | undefined {
  sheet ??= createSheet(TABLE_LIGHT_CSS);
  return sheet;
}
