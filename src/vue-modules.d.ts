// The linter's type checker cannot read a .vue file. vue-tsc resolves the real
// file first, so this declaration only applies where .vue is opaque.
declare module "*.vue" {
  import type { Component } from "vue";
  const component: Component;
  export default component;
}
