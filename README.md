# CrowdBoost

Website for CrowdBoost, an online marketing agency for startups and SaaS (social listening, community engagement, SEO and content, paid social).

- `index.html`: the one-page site
- `assets/hero-network.js` draws the interactive network behind the hero headline (no libraries). It pauses when off screen and shows a still frame for visitors who prefer reduced motion
- All motion (hero network, glows, card animations, scroll reveals) is switched off for visitors who set "reduce motion" in their system settings
- `thanks.html`: shown after the contact form is sent
- `404.html`: not-found page

Static HTML with no build step. Hosted on Netlify, which deploys every push to `main`. The contact form uses Netlify Forms (form name `contact`).

Anything highlighted in yellow (`class="ph"`) is a placeholder that still needs real content.
