# Validação da versão 1.0.0

Data: 25/11/2026. Ambiente: Windows, Node.js 24, Next.js em modo de produção e SQLite isolado, exclusivamente com pacientes fictícios.

## Resultados

- 55 testes automatizados em 15 arquivos aprovados: filas, prioridades, transferência, encerramento após três pacientes distintos, virada diária, permissões, autenticação, tablet, chat, exportação, voz e TV.
- Compilação de produção e verificação TypeScript aprovadas. ESLint aprovado para app, components (exceto componentes UI gerados), lib, hooks e instrumentation.
- Integração HTTP: 17 sessões, 120 cadastros em lotes de 12 e 36 chamadas concorrentes, sem duplicidades. 341 requisições: 329 respostas bem-sucedidas e 12 recusas esperadas de segurança/regras.
- Isolamento por atividade, autorização e desconexão da TV, revogação de sessões, exportação e mínimo de sete segundos verificados na API compilada.
- Carga sustentada: 12 clientes consultando a cada dois segundos durante 121 segundos; 732 requisições, nenhuma falha; mediana 32 ms, p95 59 ms, máximo 918 ms. Resultados locais, sem garantia de desempenho em outra infraestrutura.
- Backup realizado com servidor ativo: SQLite integrity_check OK; preservados 120 pacientes e um atendimento concluído. Cópia restaurada em diretório separado.
- Navegador: notas mostram versão 1.0.0 na área da equipe, abrem e fecham por Escape; ausentes no painel de TV. Tablet e login ficam fora da renderização das notas.

## Correções encontradas durante a revisão

- Abas antigas não podem alterar atendimentos de dias anteriores.
- Reinserção de ausentes limpa horários e responsável da chamada anterior, preservando os eventos históricos.
- Recepção pode corrigir cadastros do tablet com nome de um caractere.
- Inicialização local não importa módulos Node no runtime Edge.
- Contexto Docker exclui diretórios locais ocultos, bancos de teste e caches.

## Limites da validação

Nenhuma falha permaneceu nos testes executados. Isso não comprova ausência de todos os defeitos. Docker Desktop estava indisponível; a imagem não foi executada. A inicialização de uma segunda instância usando o backup foi recusada na autorização de execução, portanto a recuperação pela interface não foi concluída. Voz, volume, conexão entre equipamentos e operação prolongada precisam ser conferidos na unidade. Histórico volumoso ainda demanda ensaio específico; a API carrega registros acumulados antes de filtrar as filas.

A publicação no GitHub não atualiza automaticamente a instalação da unidade. Preserve o volume de dados e faça backup antes de atualizar o servidor.
