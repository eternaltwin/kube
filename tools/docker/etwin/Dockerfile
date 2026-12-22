# Eternaltwin local (tests de la connexion OAuth) : le serveur de dev d'Eternaltwin, livré comme paquet Composer (eternaltwin/cli).
# Il a ses propres comptes de démonstration (voir la documentation d'Eternaltwin) ; seulement sur cette machine (ports 127.0.0.1).
FROM php:8.3-cli
RUN apt-get update && apt-get install -y --no-install-recommends git unzip ca-certificates && rm -rf /var/lib/apt/lists/*
# composer 2.7 : le plugin de compilation d'eternaltwin/exe (civicrm/composer-compile-plugin) ne marche plus avec les versions récentes
COPY --from=composer:2.7 /usr/bin/composer /usr/bin/composer
WORKDIR /etwin
COPY composer.json ./
ENV COMPOSER_COMPILE=all COMPOSER_ALLOW_SUPERUSER=1
RUN composer install --no-interaction --no-progress
# le programme lui-même : son lanceur PHP (vendor/bin/eternaltwin) l'attend en boucle et occupe un cœur du processeur en permanence
CMD ["vendor/eternaltwin/exe/eternaltwin", "start"]
