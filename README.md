# CrowdBoost

Website for CrowdBoost, a marketing agency (search, community and social, reputation).

- `index.html`: the one-page site
- Hero photo is loaded from Unsplash (free Unsplash licence, credited on the page). A small WebGL shader adds a water ripple to it under the cursor; if WebGL isn't available the plain photo shows instead.
- All motion (ripple, glows, card animations, scroll reveals) is switched off for visitors who set "reduce motion" in their system settings
- `thanks.html`: shown after the contact form is sent
- `404.html`: not-found page

Static HTML with no build step. Hosted on Netlify, which deploys every push to `main`. The contact form uses Netlify Forms (form name `contact`).

Anything highlighted in yellow (`class="ph"`) is a placeholder that still needs real content.
