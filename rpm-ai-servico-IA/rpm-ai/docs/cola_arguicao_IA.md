# Cola para a arguição: parte de IA

## Em 30 segundos

"A cada 5 minutos, o sistema olha as últimas 2 horas dos 4 sinais do wearable e estima o risco de o
paciente piorar nas próximas 4 horas. São três detectores juntos: um modelo LightGBM treinado no eICU,
o NEWS2 parcial, que é o padrão clínico, e uma regra de tendência da FC. Um filtro descarta artefatos de
movimento, e o alerta só sobe ou desce depois de 15 minutos sustentado, para evitar fadiga de alarme.
No teste com 687 pacientes que o modelo nunca viu, ele pegou mais eventos que o NEWS2, com
26% menos alarmes falsos e mais de 2 horas de antecedência."

## Números para ter na ponta da língua

| | Modelo | NEWS2 parcial |
|---|---|---|
| AUROC | 0,86 | 0,81 |
| AUPRC | 0,15 | 0,10 |
| Sensibilidade | 68% | 61% |
| Alarmes falsos por paciente-dia | 3,4 | 4,6 |
| Antecedência média | 2,3 h | 2,3 h |

- Dados: eICU demo, 2.288 internações, 129.498 pontos de previsão (1 por hora), 2% positivos.
- Teste: 687 pacientes, separados por paciente.
- Cenários do Everson: 113 de 120 execuções corretas (11 cenários + variante, 10 sementes de ruído cada).

## Perguntas prováveis e respostas

**1. Por que eICU demo e não MIMIC-IV, como estava nos slides?**
O MIMIC-IV e o eICU completos exigem credenciamento no PhysioNet (curso de ética em pesquisa e acordo de
uso), que não sai em uma semana. O demo é aberto, tem o mesmo esquema e os mesmos sinais. Treinar na base
completa está nos trabalhos futuros.

**2. O que exatamente o modelo prevê?**
Se nas próximas 4 horas o paciente vai entrar em deterioração, definida como NEWS2 parcial ≥ 7
sustentado por 30 minutos, ou óbito na UTI.

**3. Se o rótulo vem do NEWS2, o modelo não está só aprendendo o NEWS2? (pergunta mais perigosa)**
Em parte, sim, e isso está nas limitações. Mas tiramos da avaliação todos os momentos em que o paciente
já estava em deterioração, então o modelo só ganha ponto se **antecipar**. E mesmo com o NEWS2 atual
entre as features, ele melhora o resultado porque enxerga tendência: a FR subindo e a SpO2 caindo ao
longo de 2 horas, coisa que o NEWS2 não vê, porque olha só o momento.

**4. Por que LightGBM e não deep learning, que estava nos slides (PyTorch)?**
Com dados tabulares de janela e uma base pequena, árvores com boosting costumam ser melhores que redes
neurais, treinam em segundos e são mais fáceis de explicar. Para o tamanho do demo, uma LSTM teria
risco alto de overfitting.

**5. Por que AUPRC, e não acurácia?**
Só 2% dos pontos são eventos. Um modelo que dissesse "nunca vai piorar" teria 98% de acurácia e seria
inútil. A AUPRC mede o desempenho justamente na classe rara.

**6. Como vocês evitaram vazamento de dados?**
Três cuidados: separação por paciente (ninguém aparece no treino e no teste); os limiares foram
escolhidos num conjunto de validação, nunca no teste; e as features usam só o passado (janelas que
terminam no momento da previsão).

**7. A diferença para o NEWS2 é significativa?**
Seja honesto: os intervalos de confiança da AUROC encostam um no outro, então o ganho é consistente,
mas modesto. O ganho mais claro está na AUPRC (cerca de 50% maior) e nos 26% a menos de alarmes falsos, mesmo pegando
mais eventos, que é o que importa para a enfermagem.

**8. Como o sistema lida com artefato de movimento?**
Valores fora da faixa fisiológica são descartados, e cada sinal passa por um filtro de mediana de 3
amostras: um pico isolado nunca chega ao escore. No cenário de artefato, o sistema não alertou em
nenhuma das 10 execuções.

**9. E a fadiga de alarme?**
Histerese: o nível só sobe depois de 15 minutos sustentado acima e só desce depois de 15 minutos
sustentado abaixo. Isso evita alarme de um minuto e alerta piscando.

**10. Por que o cenário de opioide não chegou a "alto"?**
Ele chega a "médio" no tempo esperado. O escore só atinge 7 nos últimos minutos do cenário de 3 horas, e
a regra de 15 minutos dispara o "alto" depois que o cenário termina. Com mais 30 minutos de cenário, chega
a "alto" em 10 de 10 execuções. É o custo assumido de reduzir alarmes falsos.

**11. Por que existe uma regra de tendência da FC fora do modelo?**
Por causa da hemorragia. Sem pressão arterial, o único sinal precoce é a FC subindo, e o NEWS2 fica
baixo. A regra é uma rede de segurança explícita e auditável para esse caso.

**12. O "risk" de 0,87 quer dizer 87% de chance?**
Não. É um escore de ordenação, não uma probabilidade calibrada (o treino compensa o desbalanceamento das
classes, o que infla os valores). Calibração está nos trabalhos futuros.

**13. Quais variáveis mais pesam?**
O NEWS2 atual, o máximo e a média da FR em 2 horas e a média e a variação da SpO2 em 2 horas. Bate com a
literatura, que aponta a FR como o sinal mais precoce de deterioração.

**14. Funcionaria em enfermaria ou em casa, que é o público do projeto?**
Não diretamente. O modelo foi treinado em UTI, onde os pacientes são mais graves; os limiares teriam
que ser recalibrados e o modelo validado numa população de enfermaria antes de qualquer uso real.

**15. E a privacidade (LGPD)?**
O serviço recebe só um ID pseudônimo e os sinais vitais: sem nome, CPF ou data de nascimento. Não
armazena nada. A base de treino é desidentificada e tem licença aberta (ODbL).

**16. Onde entra o FHIR na parte de IA?**
O serviço aceita as leituras como recursos FHIR `Observation` com códigos LOINC (`/predict/fhir`), do
jeito que o app guarda.

## Se pedirem para mostrar no código

- `ai_service/rpm/pipeline.py`: filtro de qualidade, NEWS2 e features. É o mesmo código no treino e no
  serviço.
- `ai_service/rpm/engine.py`: junta os três detectores e aplica a histerese (`_hysteresis`).
- `training/train.py`: montagem do rótulo (`build_stay`), separação por paciente e avaliação.
- `tests/run_scenarios.py`: os 11 cenários rodando pelo motor.
