"use client";

import { useRef } from 'react';
import { X } from 'lucide-react';

export function UpdateNotes({ version }: { version: string }) {
    const dialog = useRef<HTMLDialogElement>(null);
    return <>
        <footer className="update-footer">
            <button type="button" onClick={() => dialog.current?.showModal()} aria-haspopup="dialog">
                <span>v{version}</span><span aria-hidden="true">·</span>Notas de atualização
            </button>
        </footer>
        <dialog ref={dialog} className="update-dialog" aria-labelledby="update-notes-title">
            <div className="update-heading">
                <div><h2 id="update-notes-title">Notas de atualização</h2><p>Guichê · versão {version}</p></div>
                <button type="button" aria-label="Fechar notas de atualização" onClick={() => dialog.current?.close()} autoFocus><X size={20}/></button>
            </div>
            <div className="update-history">
                <section>
                    <div className="update-version"><h3>v{version}</h3><span>Atual</span><time dateTime="2026-12-30">30/12/2026</time></div>
                    <ul>
                        <li>Portal Saúde na página inicial, com acesso ao Guichê em /guiche e ao Laboratório em /lab/.</li>
                        <li>Prévia das telas reais de login com botão Entrar para abrir cada sistema, ícones próprios e espaço reservado para Pedidos em /pedidos.</li>
                        <li>Contas, sessões e permissões continuam independentes entre Guichê e Laboratório.</li>
                        <li>Atalhos antigos da TV com ?panel=tv são encaminhados para o novo endereço do painel.</li>
                    </ul>
                </section>
                <section>
                    <div className="update-version"><h3>v1.1.2</h3><time dateTime="2026-12-22">22/12/2026</time></div>
                    <ul>
                        <li>Ao encerrar e encaminhar para outra atividade, o paciente entra na fila pelo horário da chegada original à unidade, respeitando as prioridades de atendimento.</li>
                        <li>Transferências entre atividades também usam a chegada original. O encaminhamento não interrompe pacientes já chamados ou em atendimento.</li>
                    </ul>
                </section>
                <section>
                    <div className="update-version"><h3>v1.1.1</h3><time dateTime="2026-12-07">07/12/2026</time></div>
                    <ul>
                        <li>Uso de memória reduzido: caches vencidos são descartados automaticamente e dados da mesma atividade são reaproveitados com as permissões de cada usuário.</li>
                        <li>Mensagens e leituras do chat deixam de provocar recálculos desnecessários da fila.</li>
                        <li>Cadastros, chamadas e alterações consultam somente os registros necessários, mantendo prioridade, numeração e regras de atendimento.</li>
                        <li>Excel gerado em processo separado para manter a fila respondendo durante a exportação, com o mesmo conteúdo e formato.</li>
                        <li>Listagens do laboratório mais rápidas, mantendo informações, exames, transferências e permissões.</li>
                    </ul>
                </section>
                <section>
                    <div className="update-version"><h3>v1.1.0</h3><time dateTime="2026-12-07">07/12/2026</time></div>
                    <ul>
                        <li>Atendimentos disponíveis por até 24 horas a partir do registro da chegada. Após esse prazo, os registros e as chamadas vinculadas são excluídos automaticamente.</li>
                        <li>Mensagens gerais e privadas do chat disponíveis por até 24 horas após o envio, com exclusão automática após esse prazo.</li>
                        <li>O histórico e a exportação Excel respeitam o prazo de 24 horas. Na primeira inicialização desta versão, os registros que já ultrapassaram esse prazo também são removidos.</li>
                        <li>Melhorias de desempenho nas filas, no chat e nas atualizações automáticas, reduzindo consultas e gravações sem alterações.</li>
                        <li>Numeração diária, prioridade, transferências, permissões de acesso e chamadas da TV mantidas.</li>
                    </ul>
                </section>
                <section>
                    <div className="update-version"><h3>v1.0.0</h3><time dateTime="2026-11-25">25/11/2026</time></div>
                    <ul>
                        <li>Tablet simplificado: apenas o nome, sem exigir sobrenome ou data de nascimento. Aceita nome simples, completo ou texto livre.</li>
                        <li>Confirmação da senha atualizada para mostrar somente nome e atendimento escolhido.</li>
                        <li>Correção na inicialização da prévia local.</li>
                        <li>Notas de atualização disponíveis somente para a equipe, sem exibição no tablet ou na TV.</li>
                        <li>Bloqueio de alterações de atendimentos de dias anteriores por abas antigas.</li>
                        <li>Retorno de ausentes limpa os horários anteriores, mantendo as movimentações no histórico.</li>
                        <li>Correção de nomes curtos pela recepção.</li>
                    </ul>
                </section>
                <section>
                    <div className="update-version"><h3>Versão anterior</h3></div>
                    <p className="update-caption">Recursos já presentes antes desta atualização.</p>
                    <ul>
                        <li>Autoatendimento por tablet com confirmação sonora e liberação pela equipe.</li>
                        <li>Chat interno, acessos por perfil e histórico com exportação.</li>
                        <li>Reinício diário das filas à meia-noite, preservando histórico e exportações.</li>
                        <li>Correções no painel da TV e na inicialização no Windows.</li>
                    </ul>
                </section>
            </div>
        </dialog>
    </>;
}
