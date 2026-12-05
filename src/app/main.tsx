import { createElement } from "react";
import { createRoot } from "react-dom/client";
import "../ui/tokens.css";
import "../ui/base.css";
import { CaseStudio } from "./CaseStudio";

const element = document.getElementById("root")!;
element.classList.add("sd-root");
createRoot(element).render(createElement(CaseStudio));
