-- A atualização 0004 marcava com "#id" uma dose tomada ou pulada que dividia a chave com um "adiar" antigo, apagado logo depois.
-- A chave limpa volta quando ninguém mais a usa (uma linha por chave, a de menor id).
UPDATE `dose_logs` SET `dose_key` = substr(`dose_key`, 1, instr(`dose_key`, '#') - 1)
WHERE instr(`dose_key`, '#') > 0
	AND `status` IN ('TAKEN', 'SKIPPED')
	AND NOT EXISTS (
		SELECT 1 FROM `dose_logs` `o`
		WHERE `o`.`medication_id` = `dose_logs`.`medication_id` AND `o`.`dose_key` = substr(`dose_logs`.`dose_key`, 1, instr(`dose_logs`.`dose_key`, '#') - 1)
	)
	AND `id` = (
		SELECT min(`p`.`id`) FROM `dose_logs` `p`
		WHERE `p`.`medication_id` = `dose_logs`.`medication_id` AND instr(`p`.`dose_key`, '#') > 0 AND `p`.`status` IN ('TAKEN', 'SKIPPED')
			AND substr(`p`.`dose_key`, 1, instr(`p`.`dose_key`, '#') - 1) = substr(`dose_logs`.`dose_key`, 1, instr(`dose_logs`.`dose_key`, '#') - 1)
	);--> statement-breakpoint
-- Adiamentos com "#id" nunca casam com uma dose: são sobras da mesma atualização.
DELETE FROM `dose_snoozes` WHERE instr(`dose_key`, '#') > 0;
