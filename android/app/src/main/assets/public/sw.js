/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-afac4cd2'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "registerSW.js",
    "revision": "1872c500de691dce40960bb85481de07"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "620db4d8e094ab6c9cff431bae0eff11"
  }, {
    "url": "pwa-512x512.png",
    "revision": "3390c1e65d564c8c6cbac82840b1be28"
  }, {
    "url": "pwa-192x192.png",
    "revision": "84ac763764d429761fce679fbce184d3"
  }, {
    "url": "index.html",
    "revision": "f1b857d68eda74628b8ba4bbd3d3e6ea"
  }, {
    "url": "icon.svg",
    "revision": "8112aed5b53f54f08bed8a6a13bfb5df"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "a2f5de28f5de5f432a13e3b9db58dfca"
  }, {
    "url": "assets/index-CDFh9FbY.css",
    "revision": null
  }, {
    "url": "assets/index-BhqstMJS.js",
    "revision": null
  }, {
    "url": "assets/cards/vijay_white.jpg",
    "revision": null
  }, {
    "url": "assets/cards/vijay_red.jpg",
    "revision": null
  }, {
    "url": "assets/cards/vijay_raj.jpg",
    "revision": null
  }, {
    "url": "assets/cards/special_flame.jpg",
    "revision": null
  }, {
    "url": "assets/cards/patang_kite.jpg",
    "revision": null
  }, {
    "url": "assets/cards/nandi_yellow.jpg",
    "revision": null
  }, {
    "url": "assets/cards/nandi_red.jpg",
    "revision": null
  }, {
    "url": "assets/cards/mechanic_wrench.jpg",
    "revision": null
  }, {
    "url": "assets/cards/maa_safety.jpg",
    "revision": null
  }, {
    "url": "assets/cards/juice_berry.jpg",
    "revision": null
  }, {
    "url": "assets/cards/ice_cream_orange.jpg",
    "revision": null
  }, {
    "url": "assets/cards/ice_cream_blue.jpg",
    "revision": null
  }, {
    "url": "assets/cards/ginni_skier.jpg",
    "revision": null
  }, {
    "url": "assets/cards/ginni_murga.jpg",
    "revision": null
  }, {
    "url": "assets/cards/fortune_extra.jpg",
    "revision": null
  }, {
    "url": "assets/cards/deep_diya.jpg",
    "revision": null
  }, {
    "url": "assets/cards/cycle_green.jpg",
    "revision": null
  }, {
    "url": "assets/cards/coolie_yellow.jpg",
    "revision": null
  }, {
    "url": "assets/cards/coolie_blue.jpg",
    "revision": null
  }, {
    "url": "assets/cards/bilal_kitchen.jpg",
    "revision": null
  }, {
    "url": "assets/cards/asvam_horses.jpg",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "a2f5de28f5de5f432a13e3b9db58dfca"
  }, {
    "url": "icon.svg",
    "revision": "8112aed5b53f54f08bed8a6a13bfb5df"
  }, {
    "url": "pwa-192x192.png",
    "revision": "84ac763764d429761fce679fbce184d3"
  }, {
    "url": "pwa-512x512.png",
    "revision": "3390c1e65d564c8c6cbac82840b1be28"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "620db4d8e094ab6c9cff431bae0eff11"
  }, {
    "url": "manifest.webmanifest",
    "revision": "eb8de347d52d502ec1dff5128981714d"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//, /^\/ws/]
  }));
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "gstatic-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/\/models\/.*\.glb$/i, new workbox.CacheFirst({
    "cacheName": "glb-models-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 2592000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
