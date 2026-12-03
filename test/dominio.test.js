// Testes unitários das regras de negócio (não precisam do banco). Rode: npm test
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import {
  analisarPamco, calcularOee, diaProducao, formatarMinutos, minutoDiaProducao, minutosParadosNoProgramado,
  montarPamco, passaDoDia, relogio, somarCapacidade, unir,
} from '../src/dominio/index.js';
import { validarSelect } from '../src/db/somente-leitura.js';

describe('dia de produção (06:00 → 05:59)', () => {
  it('converte hora em minuto do dia de produção e volta', () => {
    assert.equal(minutoDiaProducao('06:00'), 0);
    assert.equal(minutoDiaProducao('05:59'), 1439);
    assert.equal(minutoDiaProducao('00:00'), 1080);
    assert.equal(relogio(1080), '00:00');
  });
  it('antes das 06:00 ainda é o dia anterior', () => {
    assert.equal(diaProducao(new Date(2026, 9, 31, 5, 59)), '2026-10-30');
    assert.equal(diaProducao(new Date(2026, 9, 31, 6, 0)), '2026-10-31');
  });
  it('formata minutos', () => {
    assert.equal(formatarMinutos(45), '45 min');
    assert.equal(formatarMinutos(515), '8h 35');
  });
});

describe('intervalos e capacidade', () => {
  it('une intervalos sobrepostos', () => {
    assert.deepEqual(unir([[50, 60], [0, 10], [5, 20]]), [[0, 20], [50, 60]]);
  });
  it('soma cada máquina uma vez e escolhe a unidade mais frequente', () => {
    const r = somarCapacidade([
      { codigo: 1, capacidade: 10, unidade: 'cx' }, { codigo: 1, capacidade: 10, unidade: 'cx' },
      { codigo: 2, capacidade: 5, unidade: 'CX' }, { codigo: 3, capacidade: 2, unidade: 'kg' },
    ]);
    assert.deepEqual(r, { total: 17, unidade: 'cx' });
    assert.equal(somarCapacidade([]).total, null);
  });
  it('passaDoDia só quando a quantidade exige ~24h', () => {
    assert.equal(passaDoDia('06:00', '06:00', 1440 * 10, 10), true);
    assert.equal(passaDoDia('06:00', '12:00', 3600, 10), false);
  });
});

describe('OEE', () => {
  const itens = [{ horainicio: '06:00', horafim: '12:00' }];
  it('conta paradas sobrepostas uma vez e só dentro do programado', () => {
    const paradas = [{ inicio: '07:00', fim: '08:00' }, { inicio: '07:30', fim: '08:30' }, { inicio: '13:00', fim: '14:00' }];
    assert.equal(minutosParadosNoProgramado(itens, paradas), 90);
  });
  it('OEE = disponibilidade × desempenho × qualidade', () => {
    const o = calcularOee(itens, 10, 2400, 300, 90);
    assert.equal(o.minutos_programados, 360);
    assert.equal(o.disponibilidade, 270 / 360);
    assert.equal(o.desempenho, 2700 / 2700);
    assert.equal(o.qualidade, 2400 / 2700);
    assert.ok(Math.abs(o.oee - 0.75 * (2400 / 2700)) < 1e-9);
  });
});

describe('PAMCO', () => {
  it('lançamento pontual dura até o próximo e parada curta é < 10 min', () => {
    const base = { codsetor: 1, codlinha: 1, setor: 'S', linha: 'L', codmaquina: 1, maquina: 'M1' };
    const [a] = montarPamco([
      { ...base, codmotivo: 1, motivo: 'Início', estado: 1, inicio: '06:00', fim: '06:00' },
      { ...base, codmotivo: 2, motivo: 'Ajuste', estado: 2, inicio: '07:00', fim: '07:05' },
    ]).map(analisarPamco);
    assert.equal(a.produzindo_min, 60);
    assert.equal(a.paradas, 1);
    assert.equal(a.paradas_curtas.quantidade, 1);
  });
});

describe('guarda de somente leitura', () => {
  it('aceita SELECT/WITH e palavras proibidas dentro de strings', () => {
    validarSelect('SELECT 1');
    validarSelect("WITH a AS (SELECT 1 x) SELECT * FROM a WHERE 'delete' = 'x'");
  });
  for (const sql of ['UPDATE Maquinas SET a = 1', 'SELECT * INTO t FROM Maquinas', 'SELECT 1; DROP TABLE Maquinas', 'EXEC sp_who', "SELECT '--' DELETE FROM Maquinas"]) {
    it(`bloqueia: ${sql}`, () => assert.throws(() => validarSelect(sql), /leitura/));
  }
  for (const t of ['Users', 'dbo.[users]', '"Users"', 'oauth_clients', 'USUARIOSGRUPO']) {
    it(`bloqueia dados de usuários: ${t}`, () => assert.throws(() => validarSelect(`SELECT * FROM ${t}`), /Acesso não permitido/));
  }
  it('não bloqueia colunas parecidas', () => validarSelect('SELECT codusuario FROM ControleTuneis'));
});
