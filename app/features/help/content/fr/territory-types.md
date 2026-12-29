---

slug: territory-types
title: Comment gérer les types de territoires ?
summary: Créer un type pour les hôtels ou les marchés, le régler ou le supprimer.
module: settings
permission: CanConfigureTerritorySettings
keywords: type, types, territoire, territoires, créer, supprimer, hôtel, hôtels, université, marché, résidence, laverie, lettre, zone, par zone, par entrées, durée, rôle, rôles, prospection, téléphone
related: phone-territories, territories-settings, create-territory
order: 8
---

La page **Réglages › Types de territoires** montre les types que votre assemblée utilise. Cliquez sur un type pour l’ouvrir et le modifier.

Les **Types de base** existent dans toutes les assemblées : **Porte à porte**, **Téléphones** et **Commerces**. On ne peut ni les renommer ni les supprimer, mais vous choisissez comment leurs territoires sont faits, combien de temps ils sont attribués et qui peut les recevoir. Les **Types de votre assemblée** sont ceux que vous créez pour votre secteur : des hôtels, un marché, des résidences étudiantes.

## Créer un type

1. Dans la barre latérale, ouvrez **Réglages**, puis **Types de territoires**, et cliquez sur **Nouveau type**.
2. Donnez-lui un nom dans **Nom du type**, puis une **Lettre**, ou deux. Elle commence le numéro proposé pour chaque territoire, comme H001 pour un hôtel. Deux types ne peuvent pas avoir la même.
3. Choisissez **Par entrées** pour sélectionner les adresses une par une, ou **Par zone** pour dessiner chaque territoire sur la carte.
4. Donnez un nom à l’entrée de bâtiment liée à ce type, par exemple « Résidence seniors ». C’est ce nom que l’on choisit pendant la prospection pour dire qu’un bâtiment en contient une.
5. Indiquez la **Durée d’attribution**, en jours. Passé ce délai, une attribution est en retard. Une campagne garde ses propres dates.
6. Ajoutez les rôles qui peuvent recevoir ces territoires. Si vous n’en ajoutez aucun, on peut les donner à tous les proclamateurs.
7. Cliquez sur **Créer le type**.

Un type fait par entrées a toujours une entrée à prospecter, puisque ses territoires sont faits de ces entrées. Pour un type fait par zone, c’est vous qui décidez : un marché n’a pas d’adresse à noter. Tant que des bâtiments ont une entrée de ce type, l’option reste activée.

Vous pouvez changer la lettre jusqu’à ce que le premier territoire de ce type soit créé. Ensuite, elle ne change plus.

## Passer des entrées aux zones, ou l’inverse

Vous pouvez changer d’avis à tout moment, et rien n’est supprimé.

- **Vers les zones** : chaque territoire garde sa liste d’entrées jusqu’à ce que vous dessiniez sa zone. Les bâtiments prospectés qui s’y trouvent en font alors partie, y compris ceux que vous prospecterez plus tard. Il faut un fond de carte sur l’instance.
- **Vers les entrées** : chaque territoire garde les entrées qu’il avait, et sa zone est mise de côté. Si vous revenez aux zones plus tard, les entrées qui se trouvent dans cette zone remplacent sa liste.

Si un type fait par zone n’a jamais été prospecté, ses territoires n’ont pas encore d’adresses quand vous passez aux entrées. Il faut alors nommer l’entrée, puis prospecter les bâtiments.

## Supprimer un type

Ouvrez un type de votre assemblée, puis cliquez sur la corbeille en bas du panneau. Avant de confirmer, la page vous donne les chiffres. Avec le type disparaissent :

- ses territoires, même ceux qui sont encore sortis : les proclamateurs qui les ont ne les verront plus dans **Mes territoires** ;
- toutes les attributions de ces territoires : le S-13 ne les comptera plus, même pour les années passées ;
- ses entrées notées pendant la prospection. Les bâtiments, eux, restent ;
- les campagnes terminées qui ne portaient que sur ces territoires.

Vous ne pourrez pas revenir en arrière. Si une campagne qui n’est pas terminée ne porte que sur des territoires de ce type, la suppression est refusée : changez d’abord les territoires de la campagne, ou supprimez-la.
