import { defineHandler, defineHead } from "void";
import { getDrives } from "#src/config";

// The site opens on the first drive. A 302 keeps that choice free to change.
export const loader = defineHandler(async (c) => {
  const first = getDrives(c.env)[0];
  if (first) return c.redirect(`/${first.slug}/`, 302);
  return {};
});

export const head = defineHead(() => ({ title: "Drive de @caefisica", titleTemplate: "" }));
