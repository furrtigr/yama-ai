/* Адрес сервера Yama: на Cloudflare — свой же сайт, на GitHub Pages и других копиях — основной. */
(function(){
  "use strict";
  var h = location.hostname, own = /(^|\.)yama-ai\.pages\.dev$/.test(h);
  window.YamaApi = { url: function(path){ return (own ? "" : "https://yama-ai.pages.dev") + path; } };
})();
