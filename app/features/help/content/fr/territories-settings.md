---

slug: territories-settings
title: Que règle la page Réglages › Territoires ?
summary: Types de territoires, source des adresses, durée des attributions et affichage.
module: settings
permission: CanConfigureTerritorySettings
keywords: réglages, paramètres, territoires, types, téléphone, BANO, adresses, prospection, durée, attributions, affichage, carte, PMR, accessibilité, codes postaux, zone, par zone, par entrées
related: phone-territories, bano
order: 0
---

Cette page règle les territoires de toute l’assemblée. Elle a quatre sections, de haut en bas.

## Prospection

- **Fichier de la BANO** : l’adresse `https` du fichier CSV de votre département. Vider le champ arrête la synchronisation.
- **Codes postaux** : les codes dont les adresses sont importées.
- **Validité d’une prospection** : sa durée, en mois, jusqu’à 120.

## Durée des attributions

Après le délai indiqué, une attribution est en retard. Il y a un délai par type : **Porte à porte, campus et hôtels**, **Commerces** et **Téléphone**, en jours. Une campagne a ses propres dates.

## Types de territoires

Pour chaque type, choisissez comment ses territoires sont faits :

- **Par entrées** : vous choisissez une par une les adresses de chaque territoire. C’est la façon habituelle.
- **Par zone** : vous dessinez la zone de chaque territoire sur la carte. Les bâtiments prospectés qui s’y trouvent et qui conviennent au type font automatiquement partie du territoire, y compris ceux que vous prospecterez plus tard. Il faut un fond de carte sur l’instance.

Vous pouvez changer d’avis à tout moment, et rien n’est supprimé. Quand vous passez aux zones, chaque territoire garde sa liste d’entrées jusqu’à ce que vous dessiniez sa zone. Quand vous revenez aux entrées, chaque territoire garde celles qu’il avait, et sa zone est mise de côté. Si vous choisissez de nouveau les zones plus tard, les territoires qui en ont déjà une reprennent les entrées qui s’y trouvent, à la place de leur liste.

Choisissez ensuite les rôles qui peuvent recevoir chaque type. Sans rôle choisi, tout proclamateur peut le recevoir. Sur la ligne **Téléphone**, l’interrupteur active le type téléphone, désactivé par défaut.

## Affichage

- **Afficher la carte dans Mes territoires pour les territoires basés sur les adresses** : le proclamateur voit sur une carte les entrées de son territoire. Il faut un fond de carte sur l’instance. Un territoire basé sur une zone montre toujours sa carte.
- **Afficher la liste des adresses dans Mes territoires pour les territoires basés sur les zones** : en plus de la carte, le proclamateur peut consulter la liste des adresses de sa zone. Si la carte n’est pas disponible, la liste s’affiche toujours.
- **Imprimer la liste des adresses sur la carte de territoire pour les territoires basés sur les zones** : la carte de territoire à imprimer montre le plan de la zone. Avec cette option, une seconde page donne la liste des adresses. Si le plan n’est pas disponible, la liste est toujours imprimée.
- **Accessibilité (PMR)** : montre, dans les listes et sur la page d’un territoire porte-à-porte, les entrées accessibles aux personnes à mobilité réduite.
