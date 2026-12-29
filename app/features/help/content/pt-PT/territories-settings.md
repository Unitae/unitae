---

slug: territories-settings
title: O que posso configurar em Definições › Territórios?
summary: Tipos de território, origem dos endereços, duração das designações e apresentação.
module: settings
permission: CanConfigureTerritorySettings
keywords: definições, territórios, tipos, telefone, BANO, endereços, levantamento, duração, designações, apresentação, mapa, mobilidade reduzida, acessibilidade, códigos postais, zona, por zona, por entradas
related: phone-territories, bano
order: 0
---

Esta página permite configurar os territórios de toda a congregação. Tem quatro secções, de cima para baixo.

## Levantamento de edifícios

- **Ficheiro BANO**: o endereço `https` do ficheiro CSV do seu departamento. Se limpar o campo, a sincronização é interrompida.
- **Códigos postais**: os códigos dos endereços a importar.
- **Validade do levantamento de edifícios**: durante quanto tempo o levantamento se mantém válido, em meses, até 120.

## Duração da designação

Depois de passar o prazo definido, a designação fica atrasada. Cada tipo tem o seu próprio prazo, em dias: **De casa em casa, campus e hotéis**, **Estabelecimentos comerciais** e **Telefone**. As campanhas têm datas próprias.

## Tipos de território

Para cada tipo, escolha como são feitos os seus territórios:

- **Por entradas**: escolhe um a um os endereços de cada território. É a forma habitual.
- **Por zona**: desenha a zona de cada território no mapa. Os edifícios analisados que nela se encontram e que são adequados ao tipo passam a fazer parte do território automaticamente, incluindo os que forem analisados mais tarde. É necessário que a instância tenha um mapa-base.

Pode mudar de ideias em qualquer altura, e nada é eliminado. Ao passar para zonas, cada território mantém a sua lista de entradas até que desenhe a sua zona. Ao voltar às entradas, cada território mantém as que tinha, e a sua zona fica de lado. Se mais tarde voltar a escolher as zonas, os territórios que já têm uma recuperam as entradas que nela se encontram, em vez da sua lista.

Para cada tipo, escolha as funções que o podem receber. Se não escolher nenhuma, qualquer publicador pode recebê-lo. Na linha **Telefone**, a opção ativa o tipo de território por telefone, que está desativado por predefinição.

## Apresentação

- **Mostrar o mapa em Os meus territórios para os territórios baseados em endereços**: os publicadores veem num mapa as entradas do seu território. É necessário que a instância tenha um mapa-base. Um território baseado numa zona mostra sempre o seu mapa.
- **Mostrar a lista de endereços em Os meus territórios para os territórios baseados em zonas**: além do mapa, os publicadores podem consultar a lista de endereços da sua zona. Se o mapa não estiver disponível, a lista é sempre apresentada.
- **Imprimir a lista de endereços no cartão de território para os territórios baseados em zonas**: o cartão de território impresso mostra o mapa da zona. Com esta opção, uma segunda página apresenta a lista de endereços. Se o mapa não estiver disponível, a lista é sempre impressa.
- **Acessibilidade (mobilidade reduzida)**: nas listas e na página de um território de casa em casa, identifica as entradas acessíveis a pessoas com mobilidade reduzida.
