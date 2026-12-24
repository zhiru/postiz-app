'use strict';

// These pages are public even when the pilot is closed. Never interpolate
// request data, reviewer details, cookies or OIDC parameters into their HTML.
const identities = 'https://login.grupomali.com.br/manage/externallogins';
const policy = 'https://grupomali.com.br/politica-de-privacidade/';
const terms = 'https://grupomali.com.br/termos-de-uso/';
const email = 'contato@grupomali.com.br';
const removalSubject = encodeURIComponent('Exclusão de dados do Mali Login');
const paths = {
  shield: '<path d="M12 3 4 6v6c0 4.6 4 7.6 8 9 4-1.4 8-4.4 8-9V6Z M8.7 12l2 2 4.8-5"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/>',
  key: '<circle cx="8" cy="15" r="5"/><path d="m11.5 11.5 8-8M16 7l3 3m-1-5 3 3"/>',
  exit: '<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4m-1-8h12m-5-5 5 5-5 5"/>',
};
function icon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20">${paths[name]}</svg>`;
}

function page(title, introduction, body) {
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="theme-color" content="#f5f7fb">
  <link rel="icon" href="/branding/mali-icon.svg">
  <title>${title} · Mali Acesso</title>
  <style>
    * { box-sizing: border-box }
    body { margin: 0; color: #12203a; background: #f5f7fb; font: 1rem/1.6 system-ui, sans-serif; overflow-wrap:anywhere }
    header,main,footer { width: min(100% - 2rem,46rem); margin:auto }
    header,header span,header a,.action,nav { display:flex; align-items:center; gap:.55rem }
    header { justify-content:space-between; flex-wrap:wrap; padding:1.15rem .25rem }
    header span { font-weight:760; font-size:1.15rem; letter-spacing:-.04em }
    main { background:white; border:1px solid #dce2eb; border-radius:1.5rem; padding:clamp(1.125rem,5vw,2.6rem); box-shadow:0 .75rem 2.5rem #12203a08 }
    h1,h2 { line-height:1.18; text-wrap:balance; letter-spacing:-.032em }
    h1 { margin:0 0 .8rem; font-size:clamp(1.85rem,6.5vw,2.5rem) }
    h2 { font-size:1.25rem; margin:1.75rem 0 .45rem }
    p { margin:.55rem 0; color:#384963 }
    main>p:first-of-type { font-size:1.085rem; color:#314662; padding-bottom:1.3rem; border-bottom:1px solid #dce2eb }
    a { color:#1449bf; text-decoration-thickness:1px; text-underline-offset:.2em; font-weight:620 }
    a:hover { text-decoration-thickness:2px }
    a:focus-visible { outline:3px solid #2362ef; outline-offset:4px; border-radius:.2rem }
    svg { flex-shrink:0; fill:none; stroke:currentColor; stroke-linecap:round; stroke-linejoin:round; stroke-width:1.8 }
    ol,ul { padding-left:1.35rem; margin:.55rem 0 0 }
    li { margin:.6rem 0; padding-left:.15rem }
    li::marker { color:#1449bf; font-weight:700 }
    aside { background:#eff4ff; border-radius:1rem; padding:1rem; margin-top:1.2rem }
    aside p { margin:0 }
    .action { width:fit-content; background:#154fd6; color:white; text-decoration:none; border-radius:.8rem; padding:.75rem 1rem; margin-top:1rem; line-height:1.35 }
    .action:hover { background:#1242b6 }
    header a,nav a,.action { min-height:44px; display:inline-flex; align-items:center }
    footer { padding:1rem .25rem 2rem; font-size:.895rem }
    nav { flex-wrap:wrap; column-gap:1.25rem; row-gap:0 }
    @media(max-width:24rem) { .action { width:100%; padding-inline:.75rem } header { font-size:.9rem } }
  </style>
</head>
<body>
  <header>
    <span><img src="/branding/mali-icon.svg" width="32" height="32" alt="">Mali Acesso</span>
    <a href="/entrar">${icon('exit')}Mali Posts</a>
  </header>
  <main>
    <h1>${title}</h1>
    <p>${introduction}</p>
    ${body}
  </main>
  <footer>
    <nav aria-label="Privacidade e acesso">
      <a href="/como-entrar">Como entrar</a>
      <a href="/privacidade">Privacidade</a>
      <a href="/exclusao-de-dados">Exclusão de dados</a>
      <a href="${terms}">Termos de uso</a>
    </nav>
    <p>MALI AGENCIA WEB LTDA · CNPJ 68.911.055/0001-97<br>
    <a href="mailto:${email}">${email}</a></p>
  </footer>
</body>
</html>`;
}

const privacy = page('Privacidade no login',
  'O Mali Acesso confirma sua identidade para entrar no Mali Posts. Vincular seu Facebook ou Instagram é opcional e não dá permissão para publicar.',
  `<h2>Quais dados usamos</h2>
    <ul>
      <li><strong>Conta Mali.</strong> Usamos o identificador da conta e o e-mail verificado para localizar seu acesso. Na entrada corporativa, o Google também confirma o domínio da organização. No acesso direto pelo Google, conferimos o identificador e o e-mail verificado com o cadastro que já existe no Mali Posts.</li>
      <li><strong>Facebook.</strong> O aplicativo Mali Login usa a permissão de perfil público para obter o identificador e o nome da conta.</li>
      <li><strong>Instagram profissional.</strong> O login pode aparecer como Chat NeuralTalk – IG. Usamos o identificador retornado pelo Instagram para reconhecer a conta vinculada.</li>
    </ul>
    <h2>Como funciona o vínculo</h2>
    <p>Com sua autorização, associamos o provedor e o identificador da rede à sua conta Mali. Esse vínculo permite reconhecer você nas próximas entradas. Usamos cookies de sessão e verificações de segurança para concluir o acesso e proteger a conta.</p>
    <p>O Mali Posts recebe do Mali Acesso o identificador da conta Mali e o e-mail verificado. As permissões de cada marca continuam separadas. O login não entrega ao Mali Posts o token do Facebook ou do Instagram.</p>
    <h2>Quem participa do acesso</h2>
    <p>Ao escolher um provedor, você passa pela tela dele para confirmar sua identidade. Google e Meta tratam essa interação segundo suas próprias políticas. Serviços de hospedagem e segurança podem processar dados para manter o acesso, inclusive fora do Brasil, conforme as condições e salvaguardas aplicáveis.</p>
    <p>Conectar um canal para gerenciar conteúdo ou mensagens é outra operação, com permissões próprias. Consulte a <a href="${policy}">Política de Privacidade do Grupo Mali</a> para conhecer as demais finalidades, bases legais e formas de compartilhamento.</p>
    <h2>Por quanto tempo guardamos os dados</h2>
    <p>Mantemos o vínculo enquanto você usa essa forma de acesso ou até que o remova. Registros necessários para proteger a conta, cumprir obrigações legais ou exercer direitos podem ser mantidos pelo tempo necessário a essas finalidades.</p>
    <h2>Seus direitos</h2>
    <p>Para consultar, corrigir ou excluir dados, revogar uma autorização ou saber com quem compartilhamos informações, escreva para <a href="mailto:${email}">${email}</a>. Podemos confirmar sua identidade antes de atender ao pedido. Você também pode recorrer à ANPD.</p>
    <a class="action" href="/exclusao-de-dados">${icon('shield')}Como excluir meus dados</a>`);

const deletion = page('Exclusão de dados',
  'Você pode pedir a exclusão dos dados do Mali Login e do Mali Acesso mesmo se não conseguir mais entrar na conta.',
  `<h2>Como fazer o pedido</h2>
    <ol>
      <li>Escreva para <a href="mailto:${email}?subject=${removalSubject}">${email}</a> com o assunto <strong>Exclusão de dados do Mali Login</strong>.</li>
      <li>Informe seu e-mail de acesso e se o pedido envolve Facebook, Instagram, Google ou a conta Mali. Indique se quer apagar só os dados do login social ou também outros dados do Mali Posts.</li>
      <li>Se perdeu o acesso ao e-mail cadastrado, avise na mensagem. Podemos pedir uma confirmação de identidade antes de excluir dados e responder sobre o andamento pelo canal de atendimento.</li>
    </ol>
    <a class="action" href="mailto:${email}?subject=${removalSubject}">${icon('mail')}Abrir pedido no e-mail</a>
    <aside><p><strong>Proteja sua conta.</strong> Não envie senha, código de verificação, token, chave de aplicativo ou documentos na primeira mensagem.</p></aside>
    <h2>Para remover apenas um vínculo</h2>
    <p>Entre em <a href="${identities}">Identidades externas</a> no Mali Acesso. Na seção <strong>Vinculadas</strong>, escolha <strong>Remover</strong> ao lado de Facebook ou Instagram. Mantenha outra forma de entrada válida. Se necessário, entre de novo com sua conta corporativa.</p>
    <p>Você também pode revogar a autorização nas configurações de aplicativos e sites da rede social. Se o aplicativo atender a outros serviços, confira o alcance da revogação antes de confirmar.</p>
    <h2>O que acontece depois</h2>
    <p>Remover o vínculo impede novas entradas por aquela conexão. Para excluir outros dados armazenados, faça o pedido por e-mail. Informaremos se algum registro precisar ser mantido por obrigação legal, segurança ou exercício de direitos.</p>
    <p>A exclusão de dados de acesso não apaga sua conta na rede social, as publicações já feitas nem os canais conectados por outras autorizações. Veja também a <a href="/privacidade">política de privacidade do login</a>.</p>`);

const guide = page('Como entrar no Mali Posts',
  'Se você já usava um Gmail no Mali Posts, escolha o acesso direto. Para entrar com o Google da empresa ou uma rede social vinculada, use a conta Mali.',
  `<h2>Já usava o Gmail?</h2>
    <p>Na tela inicial, escolha <strong>Entrar com Google</strong>. Confirme o mesmo Gmail que está cadastrado no Mali Posts. No celular, abra o link no Safari ou no Chrome. Se o seletor não abrir, volte à entrada e tente de novo.</p>
    <h2>Primeiro acesso com a conta Mali</h2>
    <ol>
      <li>Abra o <a href="/entrar">Mali Posts</a> e toque em <strong>Entrar com a conta Mali</strong>.</li>
      <li>No Mali Acesso, escolha Google e confirme a conta principal do Google Workspace autorizado. Um apelido de e-mail pode levar a outra conta. Se uma mensagem pedir uma organização autorizada, confira qual conta aparece no Google.</li>
      <li>A equipe precisa associar a conta verificada ao cadastro da sua marca. Se a marca não aparecer, confirme com a equipe qual e-mail foi usado. Entrar na rede social não concede acesso a uma marca.</li>
    </ol>
    <h2>Vincular Facebook ou Instagram</h2>
    <p>Após entrar com o Google corporativo, abra <strong>Identidades externas</strong>. Toque em <strong>Vincular Facebook</strong> ou <strong>Vincular Instagram</strong>. Confira o perfil na tela da Meta e confirme. Volte à lista e veja se o provedor aparece em <strong>Vinculadas</strong>.</p>
    <a class="action" href="${identities}">${icon('key')}Gerenciar meus acessos</a>
    <aside><p><strong>Durante o teste</strong>, o Facebook exige acesso ao app Mali Login. O Instagram precisa de uma conta profissional de empresa ou criador. Use o Google corporativo se a opção não estiver disponível.</p></aside>
    <h2>O Facebook informou que o recurso está indisponível?</h2>
    <p>Durante a fase de testes, confirme que o convite do Mali Login foi aceito pelo perfil certo. Se o aviso persistir, use uma forma de acesso que já funciona e informe à equipe o horário e a mensagem de erro. Não compartilhe senhas ou códigos.</p>
    <h2>Nas próximas vezes</h2>
    <p>Escolha <strong>Entrar com a conta Mali</strong> e o provedor que você vinculou. Se o vínculo expirar antes de concluir, entre de novo com o Google corporativo e repita a escolha.</p>
    <p>Para remover um vínculo ou pedir a exclusão dos dados, consulte as <a href="/exclusao-de-dados">instruções de exclusão</a>.</p>`);

module.exports = new Map([
  ['/privacidade', privacy],
  ['/exclusao-de-dados', deletion],
  ['/como-entrar', guide],
]);
