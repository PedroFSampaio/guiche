# Integração do laboratório

O Guichê continua em `https://chat.saomanuel.sp.gov.br/`. O laboratório está preparado para `https://chat.saomanuel.sp.gov.br/lab/`, com redirecionamento de `/lab` para `/lab/`.

## Execução

O Dockerfile inicia `scripts/start-unified.mjs`, que mantém três processos: o encaminhamento na porta 3000, o Next.js do Guichê em 127.0.0.1:3001 e a agenda em 127.0.0.1:3002. Somente a porta 3000 fica exposta. Cada serviço tem reinício independente; uma falha do laboratório não encerra o Guichê. O HTTPS termina no proxy externo e os cookies de produção usam Secure.

O caminho `/lab` é reservado ao laboratório. Os arquivos e APIs da agenda ficam sob esse prefixo, sem ocupar `/api/auth`, `/api/queue`, `/api/chat` ou `/_next` do Guichê. O cookie da agenda é `agenda_session`, com Path=/lab/; o cookie do Guichê continua `guiche_session`, com Path=/.

## Administrador inicial

Ao abrir /lab/ sem nenhum administrador não removido, a página apresenta **Cadastre o administrador**, com nome, usuário, senha e confirmação. A senha precisa ter pelo menos 12 caracteres. Após cadastrar, a página volta ao login normal. O cadastro inicial fica indisponível assim que existe um administrador; tentativas simultâneas só podem criar o primeiro.

A inicialização integrada e o iniciador de produção não geram senha nem criam contas por variáveis da stack. LAB_ADMIN_USER e LAB_ADMIN_PASSWORD de configurações antigas não redefinem contas nem impedem o cadastro pela página. Não é necessário consultar arquivos privados no contêiner para novas instalações.

Uma conta administrativa existente, inclusive desativada, mantém a tela de login. Nenhum usuário ou senha anterior é excluído, substituído ou redefinido automaticamente por essa atualização. O cadastro pela página só aparece quando realmente não há administrador não removido.

O cadastro usa um token emitido pela própria página e verifica a ausência de administrador novamente dentro da transação. O primeiro cadastro deve ser feito pelo responsável ao colocar a instalação no ar.

## Recuperação pelo administrador do Guichê

No login do laboratório, o link **Recuperar administrador pelo Guichê** abre o Guichê em **Equipe e acessos**. Entre com um administrador do Guichê e, em **Administração do laboratório**, clique em **Recuperar acesso do laboratório**. Escolha a conta, confirme sua senha atual do Guichê e defina uma nova senha de pelo menos 12 caracteres para o laboratório. Depois, entre em /lab/ com o usuário informado e a nova senha.

A recuperação reativa somente a conta administrativa selecionada, encerra suas sessões antigas e registra no histórico do laboratório o administrador do Guichê que autorizou a operação. Outros usuários, pacientes, agendamentos e exportações são preservados. A confirmação da senha respeita o bloqueio de tentativas do Guichê. Recepção, atendentes, TV, tablet e usuários sem sessão não podem recuperar contas.

O recurso funciona na inicialização integrada usada pelo Docker. Uma chave temporária interna é gerada automaticamente para os serviços de loopback; não requer variáveis adicionais na stack. A rota interna não é publicada pelo encaminhador e não aceita solicitações sem essa chave. Não há senha mestra, cadastro público extra nem necessidade de consultar credenciais em arquivos.

## Atualização no Portainer

1. Faça o backup do Guichê com `docker compose exec guiche node scripts/backup-local.mjs`.
2. Mantenha a stack e o volume `guiche-data` existentes. Não use `down -v` e não substitua o volume por outro vazio.
3. Atualize o Compose para acrescentar `laboratorio-data:/app/.lab-data` para preservar o banco da agenda. O IP da rede, serviço e porta externa anteriores foram preservados.
4. Reconstrua a imagem e recrie o serviço.
5. Confira o Guichê, a fila, a TV/tablet e o login do laboratório em `/lab/`.
6. Cadastre UBS, laboratórios, usuários e a escala da agenda. O banco de produção não contém contas nem pacientes fictícios da demonstração.

O proxy que já aponta o domínio para o contêiner na porta 3000 precisa repassar esses caminhos e o Host original. Se houver uma regra externa que aceite somente caminhos específicos, ela precisará permitir `/lab` e `/lab/*`. Não é necessário expor as portas internas 3001 e 3002.

## Dados e backup

O Guichê mantém `/app/.local-data/guiche.sqlite`, no volume `guiche-data`. A agenda usa `/app/.lab-data/agenda.sqlite`, no volume `laboratorio-data`. Para backup da agenda em execução:

```sh
docker compose exec guiche node laboratorio/scripts/backup.mjs /app/.lab-data/agenda.sqlite /app/.lab-data/backup-agenda.sqlite
```

O destino do backup precisa ser novo; o script recusa sobrescritas. Copie os backups para um destino protegido fora do contêiner. Preserve os dois volumes ao atualizar ou restaurar. Eventuais arquivos de credenciais de versões anteriores continuam privados e não devem ser publicados.

## Validação desta alteração

- Build de produção do Next.js aprovado.
- 56 testes do Guichê aprovados, incluindo confirmação da senha administrativa.
- 46 testes da agenda na raiz e 46 sob `/lab`, incluindo cadastro inicial, recuperação administrativa, concorrência, validações e preservação de usuários.
- Quatro testes de integração aprovados: instalação vazia aguardando cadastro, preservação de administrador anterior, encaminhamento e cadastro pela página com reinício real dos serviços e dados/sessões preservados.
- O teste do inicializador usa o build de produção real e cabeçalhos do domínio HTTPS, com HTTP interno local; não é um teste do certificado externo.
- O daemon Docker não estava disponível nesta máquina; a imagem precisa ser construída no ambiente de implantação. Não foram alterados o domínio ou o servidor de produção durante a preparação.
- O lint do código incorporado e dos arquivos novos passou sem erros, com dois avisos de variáveis/funções não utilizadas na interface já existente da agenda. O lint global também examina os testes antigos do Guichê e arquivos temporários gerados pelos testes; ele aponta erros anteriores de `no-explicit-any` em `tests/queue.test.ts` e de `require` no renderizador temporário, fora das mudanças desta integração.

Comandos: `npm run build`, `npm test`, `npm run test:laboratorio` e `npm run test:integracao`. O último exige o build pronto. Para executar os dois serviços após compilar: `npm run start:integrado`.

O código da agenda foi incorporado ao repositório público com autorização explícita do proprietário. Foram incluídos somente código, testes, documentação e exemplos sem segredos; bancos, credenciais e arquivos de ambiente locais ficaram de fora.
