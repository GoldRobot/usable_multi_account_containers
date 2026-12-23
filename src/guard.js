// Register before loading modules or reading storage. These listeners cannot
// protect channels already started by Firefox before extension registration.
var guard = (() => {
  const filter = {urls:['<all_urls>']};
  const api = {failed:false};
  const guarded = (name, fallback) => details => {
    if (details.incognito || details.cookieStoreId === 'firefox-private') return;
    if (api[name]) {
      try { return api[name](details); }
      catch { api.fault?.(details.tabId); }
    }
    return fallback();
  };
  function bind(register) {
    try { register(); } catch { api.failed=true; }
  }
  bind(()=>browser.webRequest.onBeforeRequest.addListener(guarded('before',()=>({cancel:true})),filter,['blocking']));
  bind(()=>browser.proxy.onRequest.addListener(guarded('proxy', () =>
    [{type:'socks',host:'127.0.0.1',port:1,proxyDNS:true},null]),filter));
  bind(()=>browser.webRequest.onBeforeSendHeaders.addListener(guarded('headers',()=>({cancel:true})),filter,
    ['blocking','requestHeaders']));
  bind(()=>browser.webRequest.onAuthRequired.addListener(guarded('auth',()=>({cancel:true})),filter,['blocking']));
  return api;
})();
