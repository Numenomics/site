// Switches the example models into tabs. Without JavaScript, every model stays visible.
(() => {
  const showcase = document.querySelector(".showcase");
  const tablist = showcase?.querySelector("[role=tablist]");
  if (!showcase || !tablist) return;

  const tabs = [...tablist.querySelectorAll("[role=tab]")];
  const panels = tabs.map((tab) => document.getElementById(tab.getAttribute("aria-controls")));

  function select(index) {
    tabs.forEach((tab, i) => {
      const active = i === index;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      panels[i].classList.toggle("is-active", active);
    });
  }

  tabs.forEach((tab, i) => {
    panels[i].setAttribute("role", "tabpanel");
    panels[i].setAttribute("aria-labelledby", tab.id);
    tab.addEventListener("click", () => select(i));
  });

  tablist.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const current = tabs.indexOf(document.activeElement);
    const target = {
      ArrowLeft: (current - 1 + tabs.length) % tabs.length,
      ArrowRight: (current + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (current < 0 || target === undefined) return;
    event.preventDefault();
    select(target);
    tabs[target].focus();
  });

  showcase.classList.add("is-tabbed");
  tablist.hidden = false;
})();
