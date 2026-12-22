// Knows when the on-screen keyboard is open, from the visual viewport (iOS and Android shrink it, not the page).
// CSS uses [data-keyboard] to hide the tab bar and --vvh for panels that must fit above the keyboard (the group chat).
export function watchViewport() {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  const update = () => {
    const open = window.innerHeight - vv.height * vv.scale > 140;
    root.toggleAttribute('data-keyboard', open);
    root.style.setProperty('--vvh', `${Math.round(vv.height * vv.scale)}px`);
  };
  vv.addEventListener('resize', update);
  update();
}
