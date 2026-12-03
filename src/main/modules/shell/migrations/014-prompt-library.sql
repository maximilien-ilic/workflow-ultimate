CREATE TABLE prompt_templates (id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL);
CREATE TABLE prompt_replies (id INTEGER PRIMARY KEY, body TEXT NOT NULL);
CREATE TABLE prompt_history (id INTEGER PRIMARY KEY, body TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE prompt_preferences (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL, days INTEGER NOT NULL);
INSERT INTO prompt_preferences VALUES (1, 1, 30);
INSERT INTO prompt_replies(body) VALUES
('Oui, continue'), ('Lance les tests'), ('Explique ton choix'), ('Commit et PR'), ('Annule et propose autre chose');
INSERT INTO prompt_templates(title,body) VALUES
('Corriger un bug', 'Corrige [le bug] dans @[fichier].

Comportement actuel : [ce qui se passe]
Comportement voulu : [ce qui devrait se passer]

Reproduis-le par un test qui échoue, corrige la cause, puis lance les tests du module.'),
('Nouvelle fonction', 'Ajoute [la fonction] pour [qui / pourquoi].

Critères :
- [critère 1]
- [critère 2]

Plus petit changement possible, aucune dépendance.'),
('Relire une PR', 'Relis la PR @[numéro]. Cherche les bugs, la sécurité et les tests manquants. Liste les points bloquants avec fichier:ligne, sans modifier le code.'),
('Écrire les tests', 'Écris les tests manquants de @[fichier]. Cas limites : [cas]. Ne modifie pas le code de production.'),
('Comprendre', 'Explique comment fonctionne [le sujet] dans ce dépôt, avec les fichiers clés et un exemple de parcours.'),
('Nettoyer', 'Simplifie @[fichier] sans changer son comportement. Garde les tests verts et montre un diff court.');
