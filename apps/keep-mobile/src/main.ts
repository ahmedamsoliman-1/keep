import { mountMobileApp } from "./app";

const root = document.getElementById("mobile-root");
if (root) {
  void mountMobileApp(root);
}
