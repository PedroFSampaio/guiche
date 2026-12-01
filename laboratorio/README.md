# Agenda Municipal de Laboratórios

## Endereço HTTPS de produção

O destino de produção está preparado como **https://chat.saomanuel.sp.gov.br/lab/** em `deployment.config.mjs`. `npm start` (ou `node scripts/start-production.mjs`) aplica automaticamente `BASE_PATH=/lab` e `COOKIE_SECURE=1`. A imagem Docker também utiliza essa configuração. Forneça `ADMIN_PASSWORD` pelo ambiente no primeiro início de um banco novo; não coloque a senha no código. Há um exemplo sem segredos em `.env.production.example`.

O HTTPS e o certificado são atendidos pelo proxy do domínio. O processo Node continua HTTP na rede interna. O proxy deve encaminhar `/lab` e `/lab/*` ao serviço da agenda **preservando o prefixo**; `/lab` redireciona para `/lab/`. Os demais caminhos continuam destinados ao Guichê. Esta configuração local não publica o serviço nem altera o servidor da prefeitura.

O teste local segue disponível com `Iniciar-Teste.cmd` ou `node scripts/start-integration-demo.mjs`. Para a execução local antiga na raiz, use `node server.mjs` ou `npm run start:local`.

## Teste de integração em /lab

Esta cópia foi adaptada para manter a Agenda Municipal sob `/lab/`, com login próprio e cookie `agenda_session` restrito a esse caminho. O Guichê pode permanecer na raiz do domínio com seu cadastro e banco existentes.

Para experimentar localmente, execute `node scripts/start-integration-demo.mjs` ou o arquivo `Iniciar-Teste.cmd` na pasta superior. Abra **http://127.0.0.1:4310/lab/**. Use `admin`, `ubs1` ou `lab1`, com a senha de demonstração `Teste@12345`. O banco local é `data/integracao-demo.sqlite`; nenhum dado de produção é usado. A raiz do teste mostra uma apresentação, sem executar o Guichê real.

Execute `node scripts/check-integration.mjs` para conferir a suíte nos dois caminhos. Os testes de encaminhamento usam um serviço que simula a raiz; não substituem a validação futura com a instância real do Guichê.

O servidor também aceita `BASE_PATH=/lab` ao executar `node server.mjs`. Sem essa variável, o funcionamento anterior na raiz permanece disponível. Configure `COOKIE_SECURE=1` quando houver HTTPS. O proxy deve encaminhar `/lab` e `/lab/*` **sem remover o prefixo**, conservando os outros caminhos para o Guichê. O redirecionamento de `/lab` para `/lab/` é feito pela agenda. O banco e o volume da agenda permanecem separados dos do Guichê.

Esta cópia foi obtida da branch `main`, commit `969e18548de0e66f82cb483c43af8a614a36db0b`, pelo navegador autenticado, sem alteração no GitHub.

Primeira versão funcional para validar o fluxo entre gestão municipal, UBS e laboratórios. Aplicação web com servidor Node.js, banco SQLite persistente e interface em HTML/CSS/JavaScript. Não precisa instalar pacotes nem compilar a interface.

## Executar a demonstração

Requisito: Node.js 24 ou superior, com `node:sqlite`. Abra um terminal nesta pasta e execute:

```powershell
node server.mjs --demo
```

Acesse **http://127.0.0.1:3000**. No Windows também há o script `iniciar-demo.ps1`.

| Perfil | Usuário | Senha de demonstração |
| --- | --- | --- |
| Gestão municipal | `admin` | `Teste@12345` |
| UBS Centro | `ubs1` | `Teste@12345` |
| UBS Jardim das Flores | `ubs2` | `Teste@12345` |
| UBS Vila Nova | `ubs3` | `Teste@12345` |
| Laboratório Central | `lab1` | `Teste@12345` |
| Laboratório São Lucas | `lab2` | `Teste@12345` |
| Laboratório Vida | `lab3` | `Teste@12345` |

Os nomes, endereços e paciente inicial são fictícios. Use somente dados fictícios nessa demonstração. Os dados persistem em `data/demo.sqlite` entre reinícios. Use outro `DB_PATH` se desejar uma nova base de testes, preservando a anterior.

## Funcionalidades

- Login com perfis e permissões verificadas no servidor, além da interface.
- Cadastro de UBS, laboratórios, exames e usuários; ativação/desativação de acessos.
- Escala por semana, de segunda a domingo, com um ou até dois laboratórios.
- Padrões de capacidade por laboratório; geração inicial de agendas de segunda a sexta; abertura manual de outros dias.
- Atendimento por ordem de chegada ou horário marcado, com capacidade por período/horário.
- Vagas compartilhadas por todas as UBS, sem cotas.
- Cadastro e busca de pacientes, validação de CPF e seleção de exames por caixas de marcação.
- Uma reserva por paciente, independentemente do número de exames; duplicidade ativa no mesmo dia é rejeitada, inclusive entre laboratórios.
- Comprovante imprimível com nome, CPF, nascimento, exames, laboratório, endereço e data/horário ou janela de chegada.
- Cancelamento exclusivo da UBS responsável, enquanto não houver presença e a agenda estiver aberta; libera a vaga imediatamente.
- Chegada independente da coleta; registro por exame e conclusão completa, parcial ou não realizada.
- Encerramento pelo laboratório consolida as faltas. Agenda futura ou com paciente aguardando coleta não pode ser encerrada.
- Relações por data de atendimento e laboratório, filtradas por UBS, com impressão e CSV. Cada UBS acessa apenas seus próprios agendamentos.
- A propriedade do relatório é definida pela **UBS de origem de cada agendamento**, não pelo cadastro do paciente nem pelo usuário individual. Mesmo que um paciente tenha vínculo com duas UBS, uma unidade não acessa os atendimentos registrados pela outra. Usuários da mesma UBS compartilham os registros daquela instituição. A gestão acessa todas as instituições; cada laboratório acessa a relação completa dos pacientes destinados a ele, de qualquer UBS. Esses limites também valem para comprovantes, impressão e CSV.
- Transferência individual ou em lote pela gestão, com prévia, validação de exames e capacidade, motivo, histórico e comprovante atualizado.
- Transações para reserva, cancelamento e transferência. Se um lote não couber no destino, nenhum paciente do lote é transferido.
- Histórico de operações com usuário e data/hora.
- Comprovante de **comparecimento**, independente da coleta, disponível apenas após presença registrada. A gestão pode emitir para todas as instituições; UBS e laboratórios respeitam seu vínculo de acesso. Há emissão individual nos agendamentos e emissão dos comprovantes do período na tela de relações.
- Histórico diário disponível por **6 meses de calendário a partir da data agendada**, com aviso e data de exclusão na relação. No dia em que completa seis meses, o registro do atendimento e seus exames, transferências e anotações associadas são excluídos automaticamente. Os cadastros de pacientes e seus vínculos com as UBS são preservados.

No lote de transferência, todos os selecionados vão para o período ou horário escolhido. Para destinos com horários individuais, distribua em lotes que caibam em cada horário. A movimentação dos pacientes não ocorre automaticamente ao alterar a escala.

## Roteiro para experimentar

1. Entre como `admin`. Consulte a escala das quatro semanas já criadas e, se desejar, habilite um segundo laboratório na semana atual.
2. Em **Vagas e padrões**, configure capacidade, modalidade e exames aceitos. Alterar o padrão não modifica agendas existentes. Nos dias já gerados, use o ajuste por horário; modalidade e horários podem ser reconfigurados apenas antes de existir histórico de reservas.
3. Entre como `ubs1`. Em **Agendar paciente**, busque `Demonstração` para usar o paciente inicial, ou cadastre outro paciente fictício com CPF válido. O paciente inicial já possui uma reserva no primeiro dia disponível; escolha outro dia para uma nova reserva.
4. Marque os exames, escolha uma vaga, revise e confirme. Abra o comprovante e use **Imprimir comprovante**; o diálogo de impressão permite salvar em PDF.
5. Entre como `ubs2`. Confirme que as vagas consumidas já foram descontadas e que o agendamento da outra UBS não aparece em sua relação.
6. Na UBS de origem, cancele uma reserva sem presença e confira a liberação da vaga.
7. Entre no laboratório de destino. Em **Atendimento**, registre chegada de um paciente agendado para hoje. Depois registre coleta com todos, alguns ou nenhum dos exames; informe motivo nos dois últimos casos.
8. Encerre a agenda do dia depois de concluir as coletas. Quem permaneceu aguardando comparecimento vira falta.
9. Consulte **Relações e devolutivas** no laboratório e na UBS de origem. A data do título é sempre a data agendada da coleta; a emissão aparece separadamente.
10. Como gestão, selecione pacientes sem presença em **Transferir pacientes**, escolha outro laboratório com vagas, revise o lote e confirme. Na UBS, consulte o aviso na visão geral e reimprima o comprovante atualizado.

A lista é consultada ao abrir a tela ou apertar **Consultar**. Não há atualização automática por WebSocket; todas as confirmações revalidam a capacidade no servidor.

## Testes

```powershell
node --test --test-concurrency=1 tests/workflows.test.mjs
```

Os testes usam bancos isolados em memória e portas locais temporárias. Cobrem concorrência pela última vaga, isolamento entre instituições, coleta parcial, faltas, cancelamento, atomicidade da transferência, validações, auditoria, sessões e persistência. Precisam poder conectar ao endereço de loopback. Se `npm` estiver disponível, `npm test` executa a mesma suíte.

A suíte também verifica acesso global do administrador, comprovantes de comparecimento, inclusão de instituições além das três iniciais, consultas de seis meses, fim de mês/ano bissexto e limpeza automática sem excluir o cadastro do paciente.

## Retenção das relações diárias

A regra acordada é **seis meses**, substituindo a menção inicial a dois meses. Exemplo: o atendimento agendado para 26/07/2026 pode ser consultado até 25/01/2027; em 26/01/2027, completa seis meses e seu histórico é excluído. O cadastro do paciente continua disponível para novos agendamentos.

A data de referência é a **data agendada do atendimento**, preservada no título da relação. A data de emissão não prolonga o prazo. A retenção vale para todos os perfis, inclusive administrador. Comprovantes de comparecimento também deixam de poder ser emitidos após a exclusão do atendimento.

A limpeza acontece ao iniciar o servidor, na primeira chamada de API de cada novo dia e por uma verificação a cada minuto durante a execução. Se a aplicação estiver desligada no vencimento, a limpeza ocorrerá antes de disponibilizar a API no próximo início. Datas são calculadas no fuso de São Paulo. Pacientes não têm exclusão automática; seus vínculos com as UBS são mantidos separadamente do histórico de atendimentos.

Arquivos já exportados, documentos impressos e cópias de backup não são recolhidos por essa limpeza. A operação deve definir a rotação dos backups e a guarda das cópias externas. Ao restaurar uma base antiga e iniciar esta versão, os atendimentos já vencidos são removidos antes de permitir consultas.

## Ambiente sem demonstração

Pare o servidor de demonstração com Ctrl+C. No primeiro início de um banco novo, defina uma senha administrativa com pelo menos 8 caracteres. Exemplo no PowerShell, solicitando a senha sem exibi-la:

```powershell
$env:ADMIN_PASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host 'Senha inicial da gestão' -AsSecureString)).Password
node server.mjs
```

O usuário inicial é `admin`. Essa senha só é usada ao criar o primeiro usuário; depois disso, a alteração acontece na própria aplicação. Remova a variável da sessão após encerrar a configuração: `Remove-Item Env:ADMIN_PASSWORD`. Não compartilhe senhas nem as inclua em arquivos versionados.

O banco padrão desse modo é `data/agenda.sqlite`, separado de `data/demo.sqlite`. Uma base marcada como demonstração é recusada no modo sem demonstração. Cadastre as instituições e usuários, confira o catálogo de exames e configure os padrões e a escala antes de agendar. O modo sem demonstração já inclui um catálogo inicial de seis exames, que deve ser conferido pela equipe responsável.

| Variável | Padrão | Finalidade |
| --- | --- | --- |
| `PORT` | `3000` | Porta HTTP |
| `HOST` | `127.0.0.1` | Endereço de escuta |
| `DB_PATH` | `data/agenda.sqlite` ou `data/demo.sqlite` | Caminho persistente do banco |
| `ADMIN_PASSWORD` | Sem padrão | Senha administrativa no primeiro início sem demonstração |
| `COOKIE_SECURE` | `0` | Use `1` quando acessado por HTTPS |

Para hospedar na prefeitura, mantenha o processo sob um gerenciador de serviços, com HTTPS em proxy reverso, volume persistente e acesso ao banco restrito à conta do serviço. Defina `COOKIE_SECURE=1` no ambiente com HTTPS. Sem HTTPS, cookies seguros não serão enviados pelo navegador.

### Docker opcional

O Dockerfile inclui execução sem root e volume `/app/data`. Exemplo de inicialização atrás de um proxy HTTPS no mesmo servidor:

```text
docker build -t agenda-municipal .
docker volume create agenda-dados
docker run -d --name agenda-municipal --restart unless-stopped -p 127.0.0.1:3000:3000 -v agenda-dados:/app/data -e ADMIN_PASSWORD -e COOKIE_SECURE=1 agenda-municipal
```

Nesse exemplo, `ADMIN_PASSWORD` precisa estar definida no terminal que executa o comando. O Dockerfile é fornecido como opção de empacotamento; a validação desta entrega foi feita diretamente com Node.js, sem executar Docker.

## Backup e restauração

Use a API de backup do SQLite para copiar um banco em uso, incluindo as transações confirmadas no modo WAL:

```powershell
node scripts/backup.mjs data/agenda.sqlite
# Para experimentar com a demonstração:
node scripts/backup.mjs data/demo.sqlite
```

O comando gera arquivo em `backups/`, recusa sobrescrever destinos existentes e verifica a integridade da cópia. Um caminho de destino pode ser informado como terceiro argumento. Proteja o acesso aos backups, pois contêm os dados do sistema.

Para restaurar, pare a aplicação, preserve o banco atual e seus arquivos auxiliares e coloque a cópia restaurada em **um novo caminho**. Aponte `DB_PATH` para esse novo arquivo e inicie a aplicação. Isso evita misturar arquivos WAL antigos com o banco restaurado. Teste periodicamente a restauração em ambiente separado.

## Estrutura e decisões

```text
server.mjs                 Servidor HTTP, autorização, validações e operações de banco
public/index.html          Estrutura da aplicação
public/app.js              Telas e interação com a API
public/style.css           Estilo responsivo e regras de impressão
tests/workflows.test.mjs   Testes de integração usando HTTP real
scripts/backup.mjs         Backup consistente e verificação de integridade
data/                     Bancos locais (fora do controle de versão)
```

O backend utiliza consultas parametrizadas, chaves estrangeiras, índices nas consultas de agenda e transações `BEGIN IMMEDIATE`. Senhas têm derivação scrypt com salt individual. Sessões expiram em oito horas e os tokens são armazenados como hash; o cookie é HttpOnly e SameSite=Strict. Operações autenticadas de escrita exigem token CSRF. Há limite de tamanho de requisição, limite de tentativas de login e política de conteúdo sem scripts externos.

Entidades: instituições, usuários, exames, exames aceitos por laboratório, padrões, escala semanal, agendas, horários/capacidades, pacientes, agendamentos, exames de cada agendamento, transferências, sessões e auditoria. O vínculo com a UBS fica no agendamento; trocar o laboratório preserva a UBS de origem. Comparecimento é preservado mesmo sem coleta. Coleta não representa resultado de exame.

Referências de implementação: [SQLite no Node.js](https://nodejs.org/docs/latest-v24.x/api/sqlite.html) e [criptografia no Node.js](https://nodejs.org/docs/latest-v24.x/api/crypto.html).

## Limites desta primeira versão

Esta é uma versão para homologação do fluxo. Antes de receber pacientes reais, a infraestrutura e a operação devem ser validadas com a equipe da prefeitura: HTTPS, contas individuais, permissões, backups/restauração, volume esperado e regras de guarda e acesso aos dados.

- SQLite deve ficar em disco local persistente de uma única instância do servidor. A necessidade de múltiplas instâncias ou alta disponibilidade exige evolução do banco e das sessões, por exemplo para PostgreSQL.
- Não há envio de SMS, e-mail ou WhatsApp. O aviso de transferência aparece no sistema; a UBS orienta o paciente.
- Não há integração com prontuário, sistemas externos ou resultados de exames.
- Não há bloqueio automático de feriados: abra/reconfigure as agendas apropriadas antes de disponibilizar a semana.
- Não há fila de espera, cotas por UBS, encaixe acima da capacidade nem ajuste administrativo de atendimento já finalizado.
- Cadastros básicos permitem inclusão; edição abrangente e recuperação administrativa de senha ficam para uma próxima iteração.
- A busca de pacientes de uma UBS abrange seus cadastros e pacientes já agendados por ela. CPF previamente cadastrado por outra UBS exige apoio da gestão; o compartilhamento de cadastro entre UBS ainda não tem uma tela própria.
- Comprovantes antigos em papel não podem ser recolhidos pelo sistema. A recepção deve conferir o código, a revisão e a agenda atual.
