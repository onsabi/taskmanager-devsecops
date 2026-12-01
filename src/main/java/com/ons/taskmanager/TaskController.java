package com.ons.taskmanager;

import java.net.URI;
import java.util.List;

import jakarta.validation.Valid;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Contrôleur REST qui expose l'API de gestion des tâches sous le chemin {@code /api/tasks}.
 * Les requêtes sont transmises à {@link TaskService}, qui contient la logique métier.
 */
@RestController
@RequestMapping("/api/tasks")
public class TaskController {

    private final TaskService taskService;

    /**
     * Injecte le service de gestion des tâches.
     *
     * @param taskService service utilisé pour lire et modifier les tâches
     */
    public TaskController(TaskService taskService) {
        this.taskService = taskService;
    }

    /**
     * Retourne la liste de toutes les tâches.
     * Requête : GET /api/tasks
     */
    @GetMapping
    public List<Task> list() {
        return taskService.findAll();
    }

    /**
     * Retourne une tâche à partir de son identifiant.
     * Requête : GET /api/tasks/{id}
     *
     * @param id identifiant de la tâche
     */
    @GetMapping("/{id}")
    public Task get(@PathVariable Long id) {
        return taskService.findById(id);
    }

    /**
     * Crée une nouvelle tâche. La requête est validée avant traitement.
     * Retourne le code HTTP 201 avec l'URL de la nouvelle ressource dans l'en-tête Location.
     * Requête : POST /api/tasks
     *
     * @param request données de la tâche à créer
     */
    @PostMapping
    public ResponseEntity<Task> create(@Valid @RequestBody TaskRequest request) {
        Task created = taskService.create(request);
        return ResponseEntity
                .created(URI.create("/api/tasks/" + created.id()))
                .body(created);
    }

    /**
     * Met à jour une tâche existante. La requête est validée avant traitement.
     * Requête : PUT /api/tasks/{id}
     *
     * @param id      identifiant de la tâche à modifier
     * @param request nouvelles données de la tâche
     */
    @PutMapping("/{id}")
    public Task update(@PathVariable Long id, @Valid @RequestBody TaskRequest request) {
        return taskService.update(id, request);
    }

    /**
     * Supprime une tâche. Retourne le code HTTP 204 (aucun contenu) en cas de succès.
     * Requête : DELETE /api/tasks/{id}
     *
     * @param id identifiant de la tâche à supprimer
     */
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable Long id) {
        taskService.delete(id);
        return ResponseEntity.status(HttpStatus.NO_CONTENT).build();
    }
}