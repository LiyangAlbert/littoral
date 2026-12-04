(() => {
  const paths = {
    placement:'<path d="M3 17.5 10 21l11-5-5.5-2.8M4 13.2 2 15l7.8 3.5"/><path d="M16 7c0 3.5-4.6 7.7-4.6 7.7S7 10.5 7 7a4.5 4.5 0 1 1 9 0Z"/><circle cx="11.5" cy="7" r="1.2"/>',
    diagram:'<path d="m3 15 9-8 9 8-9 5-9-5Zm1.5-1L13 18m-3.7-8.5 8.3 6.7M7.2 17.3l9-7.2"/><circle cx="12" cy="5" r="2.1"/>',
    slice:'<path d="m2.5 8 9.5-5 9.5 5v8L12 21l-9.5-5Zm0 0 9.5 5 9.5-5M12 13v8M3 12l9 5 9-5"/>',
    map:'<path d="m3 5 6-2 6 3 6-2v15l-6 2-6-3-6 2Zm6-2v15m6-12v15"/>',
    hide:'<path d="m3 3 18 18M9 6a11 11 0 0 1 3-.4c4.9 0 8.6 4.4 10 6.4a18 18 0 0 1-2.9 3.2M6.5 7.1A18 18 0 0 0 2 12c1.4 2 5.1 6.4 10 6.4 1.8 0 3.5-.6 4.9-1.4M10 10a3 3 0 0 0 4 4"/>',
    show:'<path d="M2 12c1.4-2 5-6.4 10-6.4s8.6 4.4 10 6.4c-1.4 2-5 6.4-10 6.4S3.4 14 2 12Z"/><circle cx="12" cy="12" r="2.8"/>',
    camera:'<path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h3l1.6-2h5.8l1.6 2h3A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5Z"/><circle cx="12" cy="12.5" r="3.2"/>',
    orbit:'<ellipse cx="12" cy="12" rx="11" ry="4.8" transform="rotate(-29 12 12)"/><circle cx="12" cy="12" r="2"/>',
    workspace:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M10 9v11"/>',
    flask:'<path d="M9 3h6m-5 0v6l-6 9a2 2 0 0 0 1.7 3h12.6a2 2 0 0 0 1.7-3l-6-9V3M7.5 15h9"/>',
    code:'<path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/>',
    help:'<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4 2C12 12 12 12.7 12 14m0 3h.01"/>',
    chevright:'<path d="m9 5 7 7-7 7"/>',chevdown:'<path d="m6 9 6 6 6-6"/>',
    reset:'<path d="M4 10a8 8 0 1 1 .8 7M4 4v6h6"/>',
    pause:'<rect x="6" y="4" width="3.5" height="16" rx=".8"/><rect x="14.5" y="4" width="3.5" height="16" rx=".8"/>',
    play:'<path d="m7 4 13 8-13 8Z"/>',step:'<path d="m5 5 10 7-10 7Zm13 0v14"/>',
    sliders:'<path d="M3 6h6m4 0h8M3 12h10m4 0h4M3 18h4m4 0h10"/><circle cx="11" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="9" cy="18" r="2"/>',
    pin:'<path d="M18.5 9.5c0 4.5-6.5 11-6.5 11s-6.5-6.5-6.5-11a6.5 6.5 0 1 1 13 0Z"/><circle cx="12" cy="9" r="2"/>',
    layers:'<path d="m12 3 9 5-9 5-9-5Zm-9 10 9 5 9-5M3 17l9 5 9-5"/>',
    waves:'<path d="M2 6c3-3 4 3 8 0s5 3 9 0l3-1M2 12c3-3 4 3 8 0s5 3 9 0l3-1M2 18c3-3 4 3 8 0s5 3 9 0l3-1"/>',
    route:'<circle cx="5" cy="18" r="2"/><circle cx="19" cy="6" r="2"/><path d="M7 18h7a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h7"/>',
    flow:'<path d="M3 7h12a2.5 2.5 0 1 0-2.5-2.5M3 12h16a3 3 0 1 1-3 3M3 17h5a2.5 2.5 0 1 1-2.5 2.5"/>',
    range:'<path d="M4 19 8 6l12-3-3 12Z" stroke-dasharray="3 3"/><circle cx="9" cy="14" r="1.7"/>',
    tag:'<path d="M3 4h8l10 10-7 7L3 10Z"/><circle cx="7.5" cy="7.5" r="1"/>',
    cube:'<path d="m12 2 9 5v10l-9 5-9-5V7Zm-9 5 9 5 9-5m-9 5v10"/>',
    expand:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
    plus:'<path d="M12 4v16M4 12h16"/>',minus:'<path d="M4 12h16"/>',
    focus:'<path d="M8 3H4v4m12-4h4v4M4 17v4h4m12-4v4h-4"/><circle cx="12" cy="12" r="3.3"/>',
    mouse:'<rect x="6" y="2" width="12" height="20" rx="6"/><path d="M12 6v3"/>',
    activity:'<path d="M2 13h4l3-8 5 15 3-10 2 3h3"/>',
    fleet:'<path d="M3 16 12 12l9 4-3 4H6Zm3-1V8h12v7M9 8V5h6v3m-3-3V2"/>',
    cross:'<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/>',
    x:'<path d="m6 6 12 12M18 6 6 18"/>'
  };
  window.pelagicIcon = (name,cls='') => '<svg aria-hidden="true" class="ico '+cls+'" viewBox="0 0 24 24">'+(paths[name]||'')+'</svg>';
  document.querySelectorAll('i[data-i]').forEach(el=>{el.outerHTML=window.pelagicIcon(el.dataset.i,el.className)});
})();
