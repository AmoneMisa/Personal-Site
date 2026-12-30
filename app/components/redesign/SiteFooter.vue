<script setup lang="ts">
import RedesignEmoji from "~/components/redesign/RedesignEmoji.vue";
import { useHomeContent, CONTACTS } from "~/composables/useHomeContent";
import { LEGAL_CHROME, LEGAL_ROUTES, legalLocale, type LegalDocumentKey } from "~~/shared/legal/legalContent";

const content = useHomeContent();
const f = computed(() => content.value.footer);

const localePath = useLocalePath();
const { locale, t } = useI18n();
const { resolved: sceneResolved, enabled: sceneEnabled, setEnabled: setSceneEnabled } = useSceneMotion();
// Legal links on every page: the privacy notice is how people whose data comes
// from public sources are informed (GDPR Art 14(5)(b)), so it must be reachable
// from anywhere on the site.
const legalChrome = computed(() => LEGAL_CHROME[legalLocale(locale.value)]);
const legalLinks = computed(() =>
  (Object.keys(LEGAL_ROUTES) as LegalDocumentKey[]).map((key) => ({
    key,
    label: legalChrome.value.nav[key],
    href: localePath(LEGAL_ROUTES[key]),
  }))
);
function resolveHref(href: string) {
  if (!href) return href;
  if (href.startsWith("#")) return `${localePath("/")}${href}`;
  if (href.startsWith("/")) return localePath(href);
  return href;
}

const contactLinks = computed(() =>
  [
    { label: "Telegram", href: CONTACTS.telegram, icon: "i-lucide-send" },
    { label: "WhatsApp", href: CONTACTS.whatsapp, icon: "i-lucide-message-circle" },
    { label: "LinkedIn", href: CONTACTS.linkedin, icon: "i-lucide-linkedin" },
    { label: "GitHub", href: CONTACTS.github, icon: "i-lucide-github" },
    {
      label: "Email",
      href: CONTACTS.email ? `mailto:${CONTACTS.email}` : "",
      icon: "i-lucide-mail",
    },
  ].filter((c) => c.href)
);
function isExternal(href: string) {
  return href.startsWith("http");
}
// Direct APK downloads, not store links: FlatFinder/RusticPriceConverter
// aren't published to Google Play, they're hosted straight off /public/files.
function isDownload(href: string) {
  return href.endsWith(".apk");
}
</script>

<template>
  <footer id="contact" class="site-footer">
    <div class="rd-wrap">
      <div class="site-footer__grid">
        <div class="site-footer__brand">
          <a class="site-footer__logo" :href="resolveHref('/')">
            <redesign-emoji cp="1f988" :size="20" alt="акула" />
            WhitesLove
          </a>
          <p class="site-footer__tagline">{{ f.tag }}</p>
        </div>

        <div class="site-footer__content">
          <nav class="site-footer__nav" :aria-label="f.navTitle">
            <h3 class="site-footer__column-title mono">{{ f.navTitle }}</h3>
            <div class="site-footer__nav-grid">
              <a
                v-for="l in f.navLinks"
                :key="l.label"
                class="site-footer__link"
                :href="resolveHref(l.href)"
              >{{ l.label }}</a>
            </div>
          </nav>

          <div class="site-footer__apps">
            <h3 class="site-footer__column-title mono">{{ f.appsTitle }}</h3>
            <div class="site-footer__apps-row">
              <a
                v-for="app in f.apps"
                :key="app.label"
                class="site-footer__app-link"
                :href="isDownload(app.href) ? app.href : resolveHref(app.href)"
                :download="isDownload(app.href) ? '' : undefined"
              >
                <u-icon name="i-lucide-smartphone" class="site-footer__app-icon" aria-hidden="true" />
                <span>
                  <span class="site-footer__app-label">{{ app.label }}</span>
                  <span class="site-footer__app-sub">{{ app.sub }}</span>
                </span>
              </a>
            </div>
          </div>

          <div class="site-footer__contacts">
            <h3 class="site-footer__column-title mono">{{ f.contactsTitle }}</h3>
            <div class="site-footer__contacts-row">
              <a
                v-for="c in contactLinks"
                :key="c.label"
                class="site-footer__contact-link"
                :href="c.href"
                :target="isExternal(c.href) ? '_blank' : undefined"
                :rel="isExternal(c.href) ? 'noopener noreferrer' : undefined"
              >
                <u-icon :name="c.icon" class="site-footer__contact-icon" aria-hidden="true" />
                <span>{{ c.label }}</span>
              </a>
            </div>
          </div>
        </div>
      </div>

      <div class="site-footer__bottom mono">
        <span>{{ f.copyright }}</span>
        <nav class="site-footer__legal" :aria-label="legalChrome.navTitle">
          <a v-for="l in legalLinks" :key="l.key" class="site-footer__link" :href="l.href">{{ l.label }}</a>
        </nav>
        <button v-if="sceneResolved" type="button" class="site-footer__scene" @click="setSceneEnabled(!sceneEnabled)">
          {{ t(sceneEnabled ? "common.sceneOff" : "common.sceneOn") }}
        </button>
        <span class="site-footer__motto">
          <redesign-emoji cp="1f988" :size="15" alt="акула" />
          {{ f.motto }}
        </span>
      </div>
    </div>
  </footer>
</template>

<style scoped lang="scss">
.site-footer {
  --section-title-gap: 12px;
  position: relative;
  z-index: 1;
  border-top: 1px solid var(--line);
  padding: 44px 0 32px;
  margin-top: 16px;
  background: #070c22;
  box-shadow: 0 -18px 48px rgba(4, 8, 28, 0.36);
}

.site-footer__grid {
  display: grid;
  grid-template-columns: minmax(260px, 1fr) minmax(0, 1fr);
  gap: 40px;
  align-items: start;
}

.site-footer__logo {
  display: flex;
  align-items: center;
  gap: 9px;
  font-family: "Golos Text", sans-serif;
  font-size: 17px;
  color: var(--text-primary);
}

.site-footer__scene {
  min-height: 32px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--text-muted);
  font: inherit;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;

  &:hover { color: var(--text-primary); }
  &:focus-visible { outline: 2px solid var(--accent-pink, #e0679a); outline-offset: 3px; }
}

.site-footer__tagline {
  color: var(--text-muted);
  font-size: 13px;
  max-width: 290px;
  margin-top: 14px;
  line-height: 1.6;
}

.site-footer__content {
  display: grid;
  gap: 24px;
  min-width: 0;
}

.site-footer__nav,
.site-footer__apps,
.site-footer__contacts {
  min-width: 0;
}

.site-footer__apps-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.site-footer__app-link {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  color: var(--text-muted);
  transition: border-color 0.15s, color 0.15s;
}

.site-footer__app-link:hover {
  border-color: var(--accent-pink);
  color: var(--text-primary);
}

.site-footer__app-icon {
  width: 18px;
  height: 18px;
  flex: 0 0 18px;
  color: currentColor;
}

.site-footer__app-label {
  display: block;
  font-size: 13px;
  color: var(--text-primary);
}

.site-footer__app-sub {
  display: block;
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 1px;
}

.site-footer__nav-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  column-gap: 36px;
  row-gap: 9px;
}

.site-footer__column-title {
  font-size: 11px;
  color: var(--text-muted);
  margin: 0 0 var(--section-title-gap);
  font-weight: 400;
}

.site-footer__link,
.site-footer__contact-link {
  font-size: 13.5px;
  color: var(--text-muted);
}

.site-footer__link {
  display: block;
}

.site-footer__link:hover,
.site-footer__contact-link:hover {
  color: var(--text-primary);
}

.site-footer__contacts-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
}

.site-footer__contact-link {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  flex: 0 0 auto;
  min-width: 0;
  white-space: nowrap;
}

.site-footer__contact-icon {
  width: 16px;
  height: 16px;
  flex: 0 0 16px;
  color: currentColor;
}

.site-footer__bottom {
  margin-top: 32px;
  padding-top: 18px;
  border-top: 1px solid var(--line);
  display: flex;
  justify-content: space-between;
  color: var(--text-muted);
  font-size: 12px;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}

.site-footer__legal {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 18px;
}

.site-footer__legal .site-footer__link {
  font-size: 12px;
}

.site-footer__motto {
  display: flex;
  align-items: center;
  gap: 6px;
}

@media (max-width: 980px) {
  .site-footer__grid {
    grid-template-columns: 1fr;
  }

  .site-footer__nav-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .site-footer__contacts-row {
    justify-content: flex-start;
    flex-wrap: wrap;
  }
}

@media (max-width: 700px) {
  .site-footer__contacts-row {
    gap: 12px 20px;
  }
}
</style>
