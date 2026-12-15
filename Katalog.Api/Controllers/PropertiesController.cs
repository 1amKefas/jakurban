using System.Globalization;
using Katalog.Api.Data;
using Katalog.Api.Models;
using Katalog.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Pgvector;

namespace Katalog.Api.Controllers;

[ApiController]
[Route("api/[controller]")]
public class PropertiesController : ControllerBase
{
    private readonly ApplicationDbContext _context;
    private readonly IEmbeddingService _embeddingService;
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<PropertiesController> _logger;

    public PropertiesController(
        ApplicationDbContext context,
        IEmbeddingService embeddingService,
        IServiceScopeFactory scopeFactory,
        ILogger<PropertiesController> logger)
    {
        _context = context;
        _embeddingService = embeddingService;
        _scopeFactory = scopeFactory;
        _logger = logger;
    }

    private static string FormatRupiah(decimal price)
    {
        if (price <= 0) return "Hubungi Marketing";
        return string.Format(new CultureInfo("id-ID"), "Rp {0:N0}", price);
    }

    private static void MapUnitFields(Property target, Property source, Guid projectId)
    {
        target.ProjectId = projectId;
        target.UnitCode = string.IsNullOrWhiteSpace(source.UnitCode) ? source.Title : source.UnitCode;
        target.Title = (source.Title ?? "Unit Rumah").Trim();
        target.Price = source.Price < 0 ? 0 : source.Price;
        target.Status = string.IsNullOrWhiteSpace(source.Status) ? "Tersedia" : source.Status.Trim();
        target.Description = source.Description ?? string.Empty;
        target.LandArea = source.LandArea ?? string.Empty;
        target.BuildArea = source.BuildArea ?? string.Empty;
        target.Beds = Math.Max(0, source.Beds);
        target.Baths = Math.Max(0, source.Baths);
        target.Photos = source.Photos ?? new List<string>();
        target.Videos = new List<string>();
    }

    private static async Task RemoveChunksByUnitIdsAsync(ApplicationDbContext db, ICollection<Guid> unitIds)
    {
        if (unitIds.Count == 0) return;
        var chunks = await db.DocumentChunks
            .Where(c => unitIds.Contains(c.PropertyId))
            .ToListAsync();

        if (chunks.Count > 0)
        {
            db.DocumentChunks.RemoveRange(chunks);
        }
    }

    private static async Task SyncProjectDocumentChunksCoreAsync(
        ApplicationDbContext db,
        IEmbeddingService embeddingService,
        ILogger logger,
        Guid projectId)
    {
        try
        {
            var project = await db.Projects
                .AsNoTracking()
                .Where(p => p.Id == projectId)
                .Select(p => new
                {
                    p.Id,
                    p.Name,
                    p.Location,
                    p.ExactLocation,
                    p.Electricity,
                    p.Description,
                    Units = p.Properties.OrderBy(u => u.CreatedAt).Select(u => new
                    {
                        u.Id,
                        u.Title,
                        u.UnitCode,
                        u.Price,
                        u.Status,
                        u.LandArea,
                        u.BuildArea,
                        u.Beds,
                        u.Baths,
                        u.Description
                    }).ToList()
                })
                .FirstOrDefaultAsync();

            if (project == null) return;

            var propertyIds = project.Units.Select(u => u.Id).ToList();
            if (propertyIds.Count > 0)
            {
                await RemoveChunksByUnitIdsAsync(db, propertyIds);
                await db.SaveChangesAsync();
            }

            foreach (var unit in project.Units)
            {
                var cleanCode = unit.UnitCode.Split("|CP:")[0];
                var exactLocText = string.IsNullOrWhiteSpace(project.ExactLocation) ? "-" : project.ExactLocation;
                var chunkText =
                    $"Proyek/Cluster: {project.Name}. " +
                    $"Lokasi Wilayah: {project.Location}. " +
                    $"Lokasi Presisi / Peta Embedded: {exactLocText}. " +
                    $"Daya Listrik: {project.Electricity} VA. " +
                    $"Deskripsi & Fasilitas Kawasan: {project.Description}. " +
                    $"Nama Tipe Unit: {unit.Title} (Kode: {cleanCode}). " +
                    $"Harga Resmi: {FormatRupiah(unit.Price)} (Nominal: {unit.Price:0}). " +
                    $"Status Ketersediaan: {unit.Status}. " +
                    $"Spesifikasi Teknis: Luas Tanah (LT) {unit.LandArea} m², Luas Bangunan (LB) {unit.BuildArea} m², " +
                    $"{unit.Beds} Kamar Tidur (KT), {unit.Baths} Kamar Mandi (KM). " +
                    $"Detail Unit: {unit.Description}";

                var vectorArray = await embeddingService.GenerateEmbeddingAsync(chunkText);

                db.DocumentChunks.Add(new DocumentChunk
                {
                    Id = Guid.NewGuid(),
                    PropertyId = unit.Id,
                    Content = chunkText,
                    Source = $"{project.Name} - {unit.Title}",
                    Embedding = vectorArray.Length == 1536 ? new Vector(vectorArray) : null,
                    CreatedAt = DateTime.UtcNow
                });
            }

            await db.SaveChangesAsync();
            logger.LogInformation("Auto-indexing pgvector selesai untuk project {ProjectName} ({Count} unit).", project.Name, project.Units.Count);
        }
        catch (Exception ex)
        {
            logger.LogWarning("Auto-indexing pgvector dilewati/tertunda untuk project {Id}: {Error}", projectId, ex.Message);
        }
    }

    /// <summary>
    /// Menjalankan Auto-Indexing Vector Database secara asynchronous di latar belakang (NFR-7)
    /// dengan DI scope baru agar tidak memblokir respons tombol Simpan Admin.
    /// </summary>
    private void EnqueueBackgroundVectorSync(Guid projectId)
    {
        _ = Task.Run(async () =>
        {
            using var scope = _scopeFactory.CreateScope();
            var scopedDb = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var scopedEmbedding = scope.ServiceProvider.GetRequiredService<IEmbeddingService>();
            var scopedLogger = scope.ServiceProvider.GetRequiredService<ILogger<PropertiesController>>();
            await SyncProjectDocumentChunksCoreAsync(scopedDb, scopedEmbedding, scopedLogger, projectId);
        });
    }

    // GET: api/properties
    [HttpGet]
    public async Task<ActionResult<IEnumerable<Project>>> GetProjects()
    {
        var projects = await _context.Projects
            .AsNoTracking()
            .Include(p => p.Properties.OrderBy(u => u.CreatedAt))
            .OrderByDescending(p => p.CreatedAt)
            .ToListAsync();

        return Ok(projects);
    }

    // GET: api/properties/{id}
    [HttpGet("{id:guid}")]
    public async Task<ActionResult<Project>> GetProject(Guid id)
    {
        var project = await _context.Projects
            .AsNoTracking()
            .Include(p => p.Properties.OrderBy(u => u.CreatedAt))
            .FirstOrDefaultAsync(p => p.Id == id);

        if (project == null) return NotFound();
        return Ok(project);
    }

    // POST: api/properties
    [HttpPost]
    [Authorize(Policy = "AdminOrSuperAdmin")]
    public async Task<ActionResult<Project>> CreateProject([FromBody] Project project)
    {
        if (project == null || string.IsNullOrWhiteSpace(project.Name))
            return BadRequest(new { message = "Nama proyek wajib diisi." });

        project.Id = Guid.NewGuid();
        project.Name = project.Name.Trim();
        project.Location = (project.Location ?? "").Trim();
        project.ExactLocation = (project.ExactLocation ?? "").Trim();
        project.Electricity = project.Electricity > 0 ? project.Electricity : 2200;
        project.Description = project.Description ?? string.Empty;
        project.CreatedAt = DateTime.UtcNow;
        project.Photos ??= new List<string>();
        project.Videos = new List<string>();

        if (project.Properties != null)
        {
            var baseTime = DateTime.UtcNow;
            for (int i = 0; i < project.Properties.Count; i++)
            {
                var prop = project.Properties[i];
                prop.Id = Guid.NewGuid();
                MapUnitFields(prop, prop, project.Id);
                prop.CreatedAt = baseTime.AddMilliseconds(i);
            }
        }

        _context.Projects.Add(project);
        await _context.SaveChangesAsync();
        ChatController.InvalidateProjectCache();

        // Non-blocking background indexing (FR-11, NFR-7)
        EnqueueBackgroundVectorSync(project.Id);

        return CreatedAtAction(nameof(GetProject), new { id = project.Id }, project);
    }

    // PUT: api/properties/{id}
    [HttpPut("{id:guid}")]
    [Authorize(Policy = "AdminOrSuperAdmin")]
    public async Task<ActionResult<Project>> UpdateProject(Guid id, [FromBody] Project updated)
    {
        if (updated == null || string.IsNullOrWhiteSpace(updated.Name))
            return BadRequest(new { message = "Nama proyek wajib diisi." });

        var existing = await _context.Projects
            .FirstOrDefaultAsync(p => p.Id == id);

        if (existing == null) return NotFound();

        existing.Name = updated.Name.Trim();
        existing.Location = (updated.Location ?? "").Trim();
        existing.ExactLocation = (updated.ExactLocation ?? "").Trim();
        existing.Electricity = updated.Electricity > 0 ? updated.Electricity : 2200;
        existing.Description = updated.Description ?? string.Empty;
        existing.Photos = updated.Photos ?? new List<string>();
        existing.Videos = new List<string>();

        var existingUnits = await _context.Properties
            .Where(u => u.ProjectId == id)
            .ToListAsync();

        var incomingUnits = updated.Properties ?? new List<Property>();
        var incomingIds = incomingUnits
            .Where(u => u.Id != Guid.Empty)
            .Select(u => u.Id)
            .ToHashSet();

        var unitsToRemove = existingUnits
            .Where(u => !incomingIds.Contains(u.Id))
            .ToList();

        if (unitsToRemove.Any())
        {
            await RemoveChunksByUnitIdsAsync(_context, unitsToRemove.Select(u => u.Id).ToList());
            _context.Properties.RemoveRange(unitsToRemove);
        }

        var nowBase = DateTime.UtcNow;
        for (int i = 0; i < incomingUnits.Count; i++)
        {
            var incoming = incomingUnits[i];
            var existingUnit = incoming.Id != Guid.Empty
                ? existingUnits.FirstOrDefault(u => u.Id == incoming.Id)
                : null;

            if (existingUnit != null)
            {
                MapUnitFields(existingUnit, incoming, existing.Id);
            }
            else
            {
                var newUnit = new Property { Id = Guid.NewGuid(), CreatedAt = nowBase.AddMilliseconds(i) };
                MapUnitFields(newUnit, incoming, existing.Id);
                _context.Properties.Add(newUnit);
            }
        }

        await _context.SaveChangesAsync();
        ChatController.InvalidateProjectCache();

        // Non-blocking background re-indexing (FR-12, NFR-7)
        EnqueueBackgroundVectorSync(existing.Id);

        existing.Properties = await _context.Properties
            .AsNoTracking()
            .Where(u => u.ProjectId == id)
            .OrderBy(u => u.CreatedAt)
            .ToListAsync();

        return Ok(existing);
    }

    // DELETE: api/properties/{id}
    [HttpDelete("{id:guid}")]
    [Authorize(Policy = "AdminOrSuperAdmin")]
    public async Task<IActionResult> DeleteProject(Guid id)
    {
        var existing = await _context.Projects
            .Include(p => p.Properties)
            .FirstOrDefaultAsync(p => p.Id == id);

        if (existing == null) return NotFound();

        await RemoveChunksByUnitIdsAsync(_context, existing.Properties.Select(u => u.Id).ToList());

        _context.Projects.Remove(existing);
        await _context.SaveChangesAsync();
        ChatController.InvalidateProjectCache();

        return NoContent();
    }

    // POST: api/properties/reindex
    [HttpPost("reindex")]
    [Authorize(Policy = "SuperAdminOnly")]
    public async Task<IActionResult> ReindexAllProjects()
    {
        var projectIds = await _context.Projects.Select(p => p.Id).ToListAsync();

        foreach (var pid in projectIds)
        {
            await SyncProjectDocumentChunksCoreAsync(_context, _embeddingService, _logger, pid);
        }

        var totalChunks = await _context.DocumentChunks.CountAsync();
        var embeddedChunks = await _context.DocumentChunks.CountAsync(c => c.Embedding != null);
        return Ok(new
        {
            message = "Proses Auto-Indexing Vector Database selesai.",
            projectsIndexed = projectIds.Count,
            totalDocumentChunks = totalChunks,
            embeddedDocumentChunks = embeddedChunks
        });
    }
}