# Politique de sécurité — ShinyForge

## Modèle de menace
ShinyForge est une application web **100 % client-side** sans backend, sans compte utilisateur et sans téléversement de fichiers (`connect-src 'none'`).
Les surfaces d'attaque pertinentes sont :
- **Entrées binaires non fiables** (fichiers ROM, archives NARC/BLZ/LZ4/NSO/3DS malformés pouvant provoquer un déni de service mémoire/CPU ou un parsing hors limites).
- **Injection DOM / XSS** via des métadonnées d'en-tête de ROM (verrouillée par l'absence totale d'`innerHTML` et par une CSP stricte).
- **Corruption mémoire silencieuse dans un patch généré** (mitigée par les contrôles fail-closed sur les registres, `normalizeHunks` et l'exécution des stubs en VM).
- **Chaîne d'approvisionnement CI/CD** (zéro dépendance runtime, actions GitHub épinglées par SHA, Dependabot, CodeQL).

## Signaler une vulnérabilité
Merci de **ne pas ouvrir d'issue publique** pour une faille de sécurité exploitable.
Utilise l'onglet **Security → Report a vulnerability** (GitHub Private Vulnerability Reporting) du dépôt :
- Accusé de réception visé sous **72 heures**.
- Fournis si possible un fichier synthétique minimal ou un extrait de reproduction (jamais de ROM commerciale).
