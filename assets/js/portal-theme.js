/* ARRIDA portal theme. Loaded right after the Tailwind CDN script on the
   portal, exam and result pages, so every utility class (including the
   ones the scripts build at runtime) takes the college colours. */
(function () {
  var green = { 50:'#eef5ef',100:'#d7e8da',200:'#b0d1b6',300:'#7fb38a',400:'#4f9360',500:'#2f7a44',600:'#1d6434',700:'#154d27',800:'#0f3a1d',900:'#0a2914',950:'#061a0c' };
  var purple = { 50:'#f4f1f8',100:'#e6dff0',200:'#cdbfe0',300:'#a993c8',400:'#8467ad',500:'#654693',600:'#4a2c7a',700:'#3d2465',800:'#301c50',900:'#22143a',950:'#150c25' };
  var gold = { 50:'#fbf7ea',100:'#f5ebc8',200:'#ead592',300:'#dcbb5a',400:'#cfa936',500:'#c39a22',600:'#a37f1a',700:'#7f6216',800:'#5f4912',900:'#41320d',950:'#2a2008' };
  var stone = { 50:'#f7f5ef',100:'#efece4',200:'#e2ded3',300:'#cdc7b8',400:'#a39d8e',500:'#7c776a',600:'#5f5b50',700:'#48453d',800:'#2f2d28',900:'#1f1e1a',950:'#12110f' };
  window.tailwind = window.tailwind || {};
  window.tailwind.config = {
    theme: {
      extend: {
        colors: {
          blue: green, sky: green, cyan: green, teal: green, emerald: green, green: green,
          indigo: purple, violet: purple, purple: purple,
          yellow: gold, amber: gold,
          gray: stone, slate: stone
        },
        fontFamily: {
          sans: ['"Public Sans"', 'system-ui', 'sans-serif'],
          serif: ['"Source Serif 4"', 'Georgia', 'serif'],
          mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace']
        },
        borderRadius: { xl: '0.5rem', '2xl': '0.625rem', '3xl': '0.75rem' },
        boxShadow: {
          sm: '0 1px 2px rgba(15,58,29,.06)',
          DEFAULT: '0 1px 3px rgba(15,58,29,.08)',
          md: '0 2px 6px rgba(15,58,29,.08)',
          lg: '0 4px 12px rgba(15,58,29,.08)',
          xl: '0 6px 18px rgba(15,58,29,.09)',
          '2xl': '0 10px 28px rgba(15,58,29,.12)'
        }
      }
    }
  };
})();
