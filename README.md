# Guichê — versão 1.0.0

Sistema local da unidade com usuário e senha, filas por atividade e painel da televisão. Requer Node.js 24 ou superior e dependências instaladas.

## Laboratório municipal em /lab

A imagem Docker também inclui a Agenda Municipal em **https://chat.saomanuel.sp.gov.br/lab/**. A porta externa continua sendo 3000: o inicializador encaminha `/lab` e `/lab/*` ao laboratório e mantém os demais caminhos no Guichê. O endereço e as contas do Guichê permanecem os mesmos. Os dois serviços usam bancos, cookies e permissões independentes; a interrupção de um retorna indisponibilidade somente para o respectivo caminho e o inicializador tenta reiniciá-lo.

No primeiro acesso ao laboratório, se ainda não existir administrador não removido, a página abre o cadastro do ADMIN com nome, usuário, senha e confirmação. Depois de cadastrar, volta ao login e fecha o cadastro inicial. A senha deve ter pelo menos 12 caracteres. Não é preciso configurar senha no Docker nem consultar arquivos no contêiner. Em instalações já configuradas, nenhum administrador, senha ou histórico é alterado; inclusive administradores desativados mantêm o login normal.

Se perdeu a senha do laboratório, use **Recuperar administrador pelo Guichê** no login de /lab/ ou entre como administrador do Guichê em **Equipe e acessos → Administração do laboratório**. Confirme sua senha do Guichê, escolha o administrador do laboratório e defina a nova senha. A operação é registrada, encerra sessões antigas da conta escolhida e preserva os dados existentes. Disponível na instalação integrada.

Atualize **a mesma stack** no Portainer com o Compose deste repositório. Preserve o volume `guiche-data` em `/app/.local-data` e acrescente o volume `laboratorio-data` em `/app/.lab-data`. O proxy HTTPS já destinado à porta 3000 pode continuar apontando para ela, desde que encaminhe também `/lab/*` e preserve o cabeçalho `Host`. O certificado continua no proxy da prefeitura. A imagem precisa ser reconstruída para usar o novo inicializador.

Código e instruções da agenda em [laboratorio](laboratorio/README.md). Validação e procedimentos de atualização em [docs/LABORATORIO.md](docs/LABORATORIO.md).


## Acessos

Em Equipe e acessos, a administração cadastra, edita e exclui funcionários. Senha vazia na edição mantém a atual. Alterações revogam sessões anteriores. Não é permitido excluir o próprio acesso ou deixar atendimentos pendentes sem responsável.

- Administração: recepção, atendimento, histórico, equipe e televisão.
- Recepção: pacientes e controles remotos de televisão/áudio.
- Atendentes: somente fila e histórico da atividade atribuída, com Excel diário.
- TV: apenas painel, após autorização da administração ou recepção.

A conta original de reserva **Sampaio** mantém os privilégios administrativos, fica oculta na equipe e não pode ser excluída ou alterada por outros administradores. Senhas usam scrypt com salt. Sessões HttpOnly/SameSite expiram em 12 horas; cinco falhas bloqueiam o usuário por 15 minutos. Não há recuperação por e-mail.

## Atendimento e painel

Na TV, o indicador **Próximo** mostra o código da senha aguardando. O nome do paciente aparece no anúncio quando ele é chamado; os dados pessoais da fila de espera não são enviados ao painel.

Para ativar o autoatendimento, cadastre um acesso com a função **Tablet de autoatendimento** em **Equipe e acessos**. Abra o endereço do Guichê no tablet e entre com essa conta. Na tela da recepção, em **Tablets de autoatendimento**, clique em **Liberar tablet**. A mesma área permite desconectar o dispositivo. Ao expirar a sessão, entre e autorize novamente.

A tela do tablet utiliza opções largas em uma coluna, letras grandes, etapas numeradas e confirmação ampliada, sem marca ou textos complementares. O paciente informa apenas o nome (simples ou completo, em texto livre, até 160 caracteres) e toca em **Alto Custo**, **Retirada de medicamentos** ou **Entrega de documentos**. O botão toca um bipe e anuncia a atividade quando o áudio está disponível. A janela de confirmação mostra os dados e a opção escolhida. Após tocar em **Confirmar senha**, a senha entra na fila existente e é exibida na tela; o formulário é limpo para o próximo paciente. O tablet não consulta pacientes, histórico ou chat. A recepção continua disponível para correções e atendimento prioritário.

As filas seguem prioridade e ordem de entrada por atividade e dia, no fuso de São Paulo. Transferências e atividades adicionais mantêm o registro do paciente. Cancelamentos, ausências e conclusões permanecem no histórico. O Excel informa chegada, chamada, início, responsável e resultado.

O painel alterna suavemente entre rosa (Alto Custo), amarelo (Controlados/Retirada) e cinza (Documentos). O último paciente permanece até a próxima chamada. Anúncios são serializados com mínimo de sete segundos e espera pelo término da voz. Início e ausência exigem anúncio exibido. Depois do início, é possível encerrar ou concluir e encaminhar.

Após ciência do aviso, uma pendência do dia é encerrada após três outros pacientes distintos chamados pelo mesmo responsável, sem contar como atendimento realizado. Rechamadas não incrementam essa contagem. Às 00:00, no fuso de São Paulo, as listas e chamadas do dia anterior deixam de aparecer na recepção, atendimento e TV. A numeração do novo dia reinicia em 001 por atividade. Os registros anteriores, incluindo pendências, permanecem no histórico com a situação registrada, disponíveis para consulta e exportação; a virada não exclui pacientes do banco.

Ao atualizar no Portainer, mantenha a mesma stack e o volume `guiche-data` montado em `/app/.local-data`. Reconstruir a imagem e recriar somente o serviço preserva o histórico. Antes de atualizar, faça um backup com `docker compose exec guiche node scripts/backup-local.mjs`. Não exclua o volume nem use `docker compose down -v`; criar outra stack pode criar outro volume vazio, sem acesso ao banco anterior. Na instalação local, preserve `.local-data` (ou o diretório definido em `GUICHE_DATA_DIR`).

Voz e ding-dong são controles independentes na recepção/administração. O navegador pode exigir uma interação inicial na TV para liberar áudio. A voz usa apenas uma voz local em português disponível no equipamento. Volume, voz e reprodução precisam ser conferidos na TV física. Tela cheia é configurada no navegador/equipamento; o painel não oferece Sair nem Tela cheia.

## Validação

Consulte [a validação da versão 1.0.0](docs/VALIDACAO-1.0.0.md) para resultados, correções e limites dos testes. A publicação no GitHub não substitui a conferência de áudio, rede e equipamentos na unidade.

## Chat interno

O botão **Chat da equipe**, no canto inferior direito, oferece conversa geral e mensagens privadas entre funcionários. Cada conversa privada só pode ser consultada pelos participantes, inclusive quando outro usuário é administrador. A TV e a conta reserva ficam fora do chat e da lista de contatos.

Novas mensagens geram um pop-up silencioso dentro do sistema com remetente e conversa. Clique para abrir; a contagem de não lidas permanece no botão e nos contatos. O sistema precisa estar aberto e conectado para receber os avisos; não há notificações do Windows nem som. A atualização ocorre aproximadamente a cada dois segundos.

Mensagens têm até 2.000 caracteres, nome e horário. O histórico é persistido no mesmo banco e incluído no backup. **Carregar anteriores** permite consultar além das 100 mensagens mais recentes. Excluir um acesso mantém as conversas anteriores, mas impede novos envios àquele contato.

Validação do chat: quatro testes automatizados aprovados, isolamento de conversas, controle de leitura, reenvio sem duplicação, paginação, bloqueio de TV/reserva e preservação após exclusão. A API passou também por 20 envios simultâneos em banco separado; pop-up, abertura e envio conferidos no navegador. Resultados em `outputs/revisao/chat.json`.
