🇧🇷 Português 

# Grimório – campanhas e fichas de RPG
Autor: Felipe Fernandes de Castro

# Sobre o projeto
O Grimório é um sistema web para mestres e jogadores de RPG organizarem suas campanhas em um só lugar. O mestre cria a campanha e convida os jogadores por um código; cada jogador cria suas fichas de personagem; o mestre acompanha as fichas e faz anotações; e todos podem rolar dados no próprio site, com o sorteio feito no servidor. O sistema é genérico e serve para qualquer sistema de RPG.

O projeto tem duas partes:
- Back-end: API REST em Node.js com banco SQLite (pastas src/ e test/).
- Front-end: página única em HTML, CSS e JavaScript (grimorio-rpg.html).

# Como executar
### 1. Requisitos:
Node.js 22.13 ou superior.
Não é preciso rodar npm install: o back-end não usa pacotes externos.

### 2.Iniciar o servidor
Na pasta do projeto:

```bash
npm start
```

Deve aparecer `Grimório API rodando em http://localhost:3000`. Deixe o terminal aberto.
Para conferir, abra http://localhost:3000/health no navegador (resposta: `{"ok":true}`).

Aparecem dois avisos que **não são erros**: `ExperimentalWarning: SQLite` e `JWT_SECRET não definido`. O segundo só significa que os logins são perdidos se o servidor reiniciar. Para evitar, copie o modelo e defina um segredo: `cp .env.example .env` (no Windows: `copy .env.example .env`).
Para definir o segredo crie uma frase longa e aleatoria na variavel JWT_SECRET.

### 3. Abrir o site

Com o servidor rodando, dê dois cliques em `grimorio-rpg.html` para abrir no navegador.
O site usa a API em `http://localhost:3000` (endereço na primeira linha do script do HTML).

### 4. Roteiro rápido de teste

1. Clique em **Criar uma conta**, aceite o termo e crie a conta do mestre.
2. Em **Criar campanha**, informe nome, sistema e resumo.
3. Abra a campanha, vá na aba **Mesa** e clique em **Gerar link**. Copie o código do convite.
4. Clique em **Sair** e crie uma segunda conta (jogador).
5. Na tela inicial, cole o código em **Recebeu um convite?** e entre na campanha.
6. Crie uma **ficha**, edite e veja o aviso de salvamento automático.
7. Na aba **Dados**, role `1d20` ou `2d6+3`.
8. Entre de novo como mestre: a ficha do jogador aparece em modo leitura, com campo de anotação.

### 5. Testes automatizados

```bash
npm test
```

São 10 testes da API (autenticação, permissões do mestre e do jogador, convites, fichas, dados, exclusão de conta).


### 6. Ver os dados gravados

```bash
node ver-banco.js            # todas as tabelas
node ver-banco.js usuarios   # só uma tabela
```
