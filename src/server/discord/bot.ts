import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
  AttachmentBuilder,
  ChannelType,
  ChatInputCommandInteraction,
  ChannelSelectMenuInteraction,
  ButtonInteraction,
  ModalSubmitInteraction,
  ActionRowBuilder,
  ChannelSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  TextChannel,
  PermissionFlagsBits
} from 'discord.js';
import { AppConfig } from '../config.js';
import {
  Repository,
  CosmeticRecord,
  AdminPermission,
  ALL_PERMISSIONS,
  DEFAULT_ADMIN_PERMISSIONS
} from '../db/repository.js';
import { parsePermissions } from '../auth/auth.js';

export interface DiscordBotStatus {
  enabled: boolean;
  ready: boolean;
  tag: string | null;
  guilds: number;
}

export class CozmeticsDiscordBot {
  private client: Client | null = null;
  private ready = false;

  constructor(
    private config: AppConfig,
    private repo: Repository
  ) {}

  async start(): Promise<void> {
    if (!this.config.discordBotToken) {
      console.log('  [Discord] DISCORD_BOT_TOKEN not set — Discord bot disabled.');
      return;
    }

    const client = new Client({
      intents: [GatewayIntentBits.Guilds]
    });
    this.client = client;

    client.once('clientReady', async () => {
      this.ready = true;
      console.log(`  [Discord] Logged in as ${client.user?.tag} (${client.guilds.cache.size} guild(s))`);
      await this.registerSlashCommands();
    });

    client.on('interactionCreate', async (interaction) => {
      try {
        if (interaction.isChatInputCommand()) {
          await this.handleCommand(interaction);
        } else if (interaction.isChannelSelectMenu()) {
          await this.handleChannelSelect(interaction);
        } else if (interaction.isButton()) {
          await this.handleButton(interaction);
        } else if (interaction.isModalSubmit()) {
          await this.handleModalSubmit(interaction);
        }
      } catch (err: any) {
        console.error('[Discord] Interaction error:', err);
        const msg = `An error occurred: ${err?.message || 'Unknown error'}`;
        if (interaction.isRepliable()) {
          if (interaction.replied || interaction.deferred) {
            await interaction.followUp({ content: msg, ephemeral: true }).catch(() => {});
          } else {
            await interaction.reply({ content: msg, ephemeral: true }).catch(() => {});
          }
        }
      }
    });

    try {
      await client.login(this.config.discordBotToken);
    } catch (err: any) {
      console.error('[Discord] Failed to login bot:', err?.message || err);
      this.client = null;
      this.ready = false;
    }
  }

  async stop(): Promise<void> {
    if (this.client) {
      await this.client.destroy();
      this.client = null;
      this.ready = false;
    }
  }

  getStatus(): DiscordBotStatus {
    return {
      enabled: Boolean(this.config.discordBotToken),
      ready: this.ready,
      tag: this.client?.user?.tag ?? null,
      guilds: this.client?.guilds.cache.size ?? 0
    };
  }

  private async registerSlashCommands(): Promise<void> {
    if (!this.client?.user || !this.config.discordBotToken) return;

    const commands = [
      new SlashCommandBuilder()
        .setName('admin')
        .setDescription('Manage Cozmetics Studio admins (Owner only)')
        .addSubcommand((sub) =>
          sub
            .setName('add')
            .setDescription('Grant a Discord user admin access to Cozmetics Studio')
            .addUserOption((opt) => opt.setName('user').setDescription('Discord user to add').setRequired(true))
        )
        .addSubcommand((sub) =>
          sub
            .setName('remove')
            .setDescription('Revoke a Discord user admin access')
            .addUserOption((opt) => opt.setName('user').setDescription('Discord user to remove').setRequired(true))
        )
        .addSubcommand((sub) => sub.setName('list').setDescription('List all Cozmetics Studio admins')),

      new SlashCommandBuilder()
        .setName('setup')
        .setDescription('Open interactive channel setup panel (only visible to you)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

      new SlashCommandBuilder()
        .setName('catalog')
        .setDescription('Manage Discord catalog channel sync')
        .addSubcommand((sub) =>
          sub.setName('sync').setDescription('Sync all published cosmetics to the Discord catalog channel')
        ),

      new SlashCommandBuilder()
        .setName('cosmetic')
        .setDescription('Look up a cosmetic by #number, name, or ID')
        .addStringOption((opt) =>
          opt.setName('query').setDescription('Cosmetic #number (e.g. 100), name, or ID').setRequired(true)
        ),

      new SlashCommandBuilder()
        .setName('list')
        .setDescription('List published cosmetics')
        .addStringOption((opt) =>
          opt
            .setName('category')
            .setDescription('Filter by category')
            .setRequired(false)
            .addChoices(
              { name: 'WINGS', value: 'WINGS' },
              { name: 'PET', value: 'PET' },
              { name: 'AURA', value: 'AURA' },
              { name: 'HEADWEAR', value: 'HEADWEAR' },
              { name: 'FACE', value: 'FACE' },
              { name: 'BACK', value: 'BACK' },
              { name: 'FISTS', value: 'FISTS' },
              { name: 'BOOTS', value: 'BOOTS' }
            )
        ),

      new SlashCommandBuilder().setName('stats').setDescription('View Cozmetics catalogue statistics')
    ].map((c) => c.toJSON());

    const rest = new REST({ version: '10' }).setToken(this.config.discordBotToken);
    const appId = this.client.user.id;
    const guildId = this.config.discordGuildId || this.repo.getSetting('discord_guild_id');

    try {
      if (guildId) {
        await rest.put(Routes.applicationGuildCommands(appId, guildId), { body: commands });
        console.log(`  [Discord] Registered ${commands.length} guild slash commands for ${guildId}`);
      } else {
        await rest.put(Routes.applicationCommands(appId), { body: commands });
        console.log(`  [Discord] Registered ${commands.length} global slash commands`);
      }
    } catch (err: any) {
      console.error('[Discord] Failed to register slash commands:', err?.message || err);
    }
  }

  private isOwnerUser(discordUserId: string): boolean {
    if (this.config.ownerDiscordId && this.config.ownerDiscordId === discordUserId) {
      return true;
    }
    const admin = this.repo.getAdminByDiscordId(discordUserId);
    return admin?.role === 'owner';
  }

  private hasDiscordPermission(discordUserId: string, perm: AdminPermission): boolean {
    if (this.isOwnerUser(discordUserId)) return true;
    const admin = this.repo.getAdminByDiscordId(discordUserId);
    if (!admin) return false;
    return parsePermissions(admin.permissions).includes(perm);
  }

  private async handleCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const cmd = interaction.commandName;

    if (cmd === 'admin') {
      await this.handleAdminCommand(interaction);
      return;
    }
    if (cmd === 'setup') {
      await this.handleSetupCommand(interaction);
      return;
    }
    if (cmd === 'catalog') {
      await this.handleCatalogCommand(interaction);
      return;
    }

    // Public info commands: enforce commands channel if configured (admins/owner bypass)
    const commandsChannelId = this.repo.getSetting('commands_channel_id');
    const isStaff = Boolean(this.repo.getAdminByDiscordId(interaction.user.id)) || this.isOwnerUser(interaction.user.id);
    if (commandsChannelId && interaction.channelId !== commandsChannelId && !isStaff) {
      await interaction.reply({
        content: `Please use <#${commandsChannelId}> for cosmetic lookup commands.`,
        ephemeral: true
      });
      return;
    }

    if (cmd === 'cosmetic') {
      await this.handleCosmeticLookup(interaction);
    } else if (cmd === 'list') {
      await this.handleListCommand(interaction);
    } else if (cmd === 'stats') {
      await this.handleStatsCommand(interaction);
    }
  }

  private async handleAdminCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const sub = interaction.options.getSubcommand();

    if (sub === 'list') {
      const isStaff = Boolean(this.repo.getAdminByDiscordId(interaction.user.id)) || this.isOwnerUser(interaction.user.id);
      if (!isStaff) {
        await interaction.reply({ content: 'You do not have permission to view the admin list.', ephemeral: true });
        return;
      }
      const admins = this.repo.getAllAdmins();
      if (admins.length === 0) {
        await interaction.reply({ content: 'No admins registered yet.', ephemeral: true });
        return;
      }
      const lines = admins.map((a) => {
        const badge = a.role === 'owner' ? '👑 Owner' : '🛡️ Admin';
        const mention = a.discord_id ? `<@${a.discord_id}>` : a.username;
        return `• ${badge} — ${mention} (\`${a.username}\`)`;
      });
      const embed = new EmbedBuilder()
        .setTitle('Cozmetics Studio Staff')
        .setDescription(lines.join('\n'))
        .setColor(0x6366f1);
      await interaction.reply({ embeds: [embed], ephemeral: true });
      return;
    }

    if (!this.isOwnerUser(interaction.user.id)) {
      await interaction.reply({
        content: 'Only the **Owner** can add or remove admins.',
        ephemeral: true
      });
      return;
    }

    const target = interaction.options.getUser('user', true);

    if (sub === 'add') {
      const existing = this.repo.getAdminByDiscordId(target.id);
      if (existing) {
        await interaction.reply({ content: `<@${target.id}> is already an admin.`, ephemeral: true });
        return;
      }
      this.repo.upsertDiscordAdmin({
        discordId: target.id,
        username: target.username,
        avatarUrl: target.displayAvatarURL(),
        role: 'admin',
        permissions: [...DEFAULT_ADMIN_PERMISSIONS],
        addedBy: interaction.user.username
      });
      this.repo.addAuditLog({
        action: 'ADMIN_ADD',
        actorId: interaction.user.id,
        actorName: interaction.user.username,
        target: `${target.username} (${target.id})`,
        details: 'Added via Discord /admin add'
      });
      await this.logAdminAction(
        'Admin Added',
        `<@${target.id}> (\`${target.username}\`) was granted admin access by <@${interaction.user.id}>.`,
        interaction.user.username,
        0x10b981
      );
      await interaction.reply({
        content: `Added <@${target.id}> as a Cozmetics Studio Admin! You can customize their permissions in the web Admin Panel.`,
        ephemeral: true
      });
    } else if (sub === 'remove') {
      const existing = this.repo.getAdminByDiscordId(target.id);
      if (!existing) {
        await interaction.reply({ content: `<@${target.id}> is not an admin.`, ephemeral: true });
        return;
      }
      if (existing.role === 'owner') {
        await interaction.reply({ content: 'Cannot remove the Owner.', ephemeral: true });
        return;
      }
      this.repo.deleteAdmin(existing.id);
      this.repo.addAuditLog({
        action: 'ADMIN_REMOVE',
        actorId: interaction.user.id,
        actorName: interaction.user.username,
        target: `${target.username} (${target.id})`,
        details: 'Removed via Discord /admin remove'
      });
      await this.logAdminAction(
        'Admin Removed',
        `<@${target.id}> (\`${target.username}\`) was removed from admins by <@${interaction.user.id}>.`,
        interaction.user.username,
        0xef4444
      );
      await interaction.reply({
        content: `Removed <@${target.id}> from Cozmetics Studio Admins.`,
        ephemeral: true
      });
    }
  }

  private describeChannel(channelId: string | null): string {
    if (!channelId) return '*Not set*';
    const ch = this.client?.channels.cache.get(channelId);
    if (ch && 'parent' in ch && ch.parent) {
      return `<#${channelId}> (Category: **${ch.parent.name}** • \`${channelId}\`)`;
    }
    return `<#${channelId}> (\`${channelId}\`)`;
  }

  private buildSetupPanelPayload(statusNote?: string) {
    const logId = this.repo.getSetting('log_channel_id');
    const catId = this.repo.getSetting('catalog_channel_id');
    const cmdId = this.repo.getSetting('commands_channel_id');

    const embed = new EmbedBuilder()
      .setTitle('Cozmetics Channel Setup')
      .setColor(0x6366f1)
      .setDescription(
        (statusNote ? `${statusNote}\n\n` : '') +
          'Select any channel dropdown below to update **just that channel**.\n' +
          'If two channels share the same name, use **Set by Channel ID** below.\n\n' +
          `• **Log Channel:** ${this.describeChannel(logId)}\n` +
          `• **Catalog Showcase:** ${this.describeChannel(catId)}\n` +
          `• **Commands Channel:** ${this.describeChannel(cmdId)}`
      )
      .setFooter({ text: 'Only you can see this setup panel.' });

    const logSelect = new ChannelSelectMenuBuilder()
      .setCustomId('setup_select:log_channel_id')
      .setPlaceholder('Select Log Channel...')
      .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setMinValues(1)
      .setMaxValues(1);
    if (logId) logSelect.setDefaultChannels(logId);

    const catSelect = new ChannelSelectMenuBuilder()
      .setCustomId('setup_select:catalog_channel_id')
      .setPlaceholder('Select Catalog Showcase Channel...')
      .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setMinValues(1)
      .setMaxValues(1);
    if (catId) catSelect.setDefaultChannels(catId);

    const cmdSelect = new ChannelSelectMenuBuilder()
      .setCustomId('setup_select:commands_channel_id')
      .setPlaceholder('Select Commands Channel...')
      .setChannelTypes(ChannelType.GuildText)
      .setMinValues(1)
      .setMaxValues(1);
    if (cmdId) cmdSelect.setDefaultChannels(cmdId);

    const row1 = new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(logSelect);
    const row2 = new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(catSelect);
    const row3 = new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(cmdSelect);
    const row4 = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId('setup_modal_open')
        .setLabel('Set by Channel ID')
        .setStyle(ButtonStyle.Secondary)
    );

    return {
      embeds: [embed],
      components: [row1, row2, row3, row4]
    };
  }

  private async handleSetupCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!this.hasDiscordPermission(interaction.user.id, 'manage_bot_settings')) {
      await interaction.reply({
        content: 'You do not have permission to configure bot channels.',
        ephemeral: true
      });
      return;
    }

    if (interaction.guildId) {
      this.repo.setSetting('discord_guild_id', interaction.guildId);
    }

    await interaction.reply({
      ...this.buildSetupPanelPayload(),
      ephemeral: true
    });
  }

  private async handleChannelSelect(interaction: ChannelSelectMenuInteraction): Promise<void> {
    if (!interaction.customId.startsWith('setup_select:')) return;

    if (!this.hasDiscordPermission(interaction.user.id, 'manage_bot_settings')) {
      await interaction.reply({
        content: 'You do not have permission to configure bot channels.',
        ephemeral: true
      });
      return;
    }

    const settingKey = interaction.customId.split(':')[1];
    const allowed = new Set(['log_channel_id', 'catalog_channel_id', 'commands_channel_id']);
    if (!allowed.has(settingKey)) return;

    const channelId = interaction.values[0];
    if (interaction.guildId) {
      this.repo.setSetting('discord_guild_id', interaction.guildId);
    }
    this.repo.setSetting(settingKey, channelId);

    const labelMap: Record<string, string> = {
      log_channel_id: 'Log Channel',
      catalog_channel_id: 'Catalog Showcase',
      commands_channel_id: 'Commands Channel'
    };

    this.repo.addAuditLog({
      action: 'BOT_SETTINGS',
      actorId: interaction.user.id,
      actorName: interaction.user.username,
      target: settingKey,
      details: `Updated ${settingKey} to <#${channelId}> (${channelId}) via /setup`
    });

    await interaction.update(
      this.buildSetupPanelPayload(`Updated **${labelMap[settingKey]}** to <#${channelId}>.`)
    );
  }

  private async handleButton(interaction: ButtonInteraction): Promise<void> {
    if (interaction.customId !== 'setup_modal_open') return;
    if (!this.hasDiscordPermission(interaction.user.id, 'manage_bot_settings')) {
      await interaction.reply({
        content: 'You do not have permission to configure bot channels.',
        ephemeral: true
      });
      return;
    }

    const modal = new ModalBuilder()
      .setCustomId('setup_modal_submit')
      .setTitle('Set Channels by ID');

    const logInput = new TextInputBuilder()
      .setCustomId('log_channel_id')
      .setLabel('Log Channel ID (leave blank to keep current)')
      .setStyle(TextInputStyle.Short)
      .setRequired(false)
      .setValue(this.repo.getSetting('log_channel_id') || '');

    const catInput = new TextInputBuilder()
      .setCustomId('catalog_channel_id')
      .setLabel('Catalog Showcase Channel ID')
      .setStyle(TextInputStyle.Short)
      .setRequired(false)
      .setValue(this.repo.getSetting('catalog_channel_id') || '');

    const cmdInput = new TextInputBuilder()
      .setCustomId('commands_channel_id')
      .setLabel('Commands Channel ID')
      .setStyle(TextInputStyle.Short)
      .setRequired(false)
      .setValue(this.repo.getSetting('commands_channel_id') || '');

    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(logInput),
      new ActionRowBuilder<TextInputBuilder>().addComponents(catInput),
      new ActionRowBuilder<TextInputBuilder>().addComponents(cmdInput)
    );

    await interaction.showModal(modal);
  }

  private async handleModalSubmit(interaction: ModalSubmitInteraction): Promise<void> {
    if (interaction.customId !== 'setup_modal_submit') return;
    if (!this.hasDiscordPermission(interaction.user.id, 'manage_bot_settings')) {
      await interaction.reply({
        content: 'You do not have permission to configure bot channels.',
        ephemeral: true
      });
      return;
    }

    const keys = ['log_channel_id', 'catalog_channel_id', 'commands_channel_id'] as const;
    const updated: string[] = [];
    for (const key of keys) {
      const val = interaction.fields.getTextInputValue(key).trim();
      if (val && /^\d{15,22}$/.test(val)) {
        this.repo.setSetting(key, val);
        updated.push(`${key}=${val}`);
      }
    }

    if (interaction.guildId) {
      this.repo.setSetting('discord_guild_id', interaction.guildId);
    }

    if (updated.length > 0) {
      this.repo.addAuditLog({
        action: 'BOT_SETTINGS',
        actorId: interaction.user.id,
        actorName: interaction.user.username,
        target: 'Discord Channels',
        details: `Updated via /setup ID modal: ${updated.join(', ')}`
      });
    }

    await interaction.reply({
      ...this.buildSetupPanelPayload('Channel IDs updated!'),
      ephemeral: true
    });
  }

  private async handleCatalogCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!this.hasDiscordPermission(interaction.user.id, 'catalog_sync')) {
      await interaction.reply({
        content: 'You do not have the `catalog_sync` permission.',
        ephemeral: true
      });
      return;
    }

    const catalogChannelId = this.repo.getSetting('catalog_channel_id');
    if (!catalogChannelId) {
      await interaction.reply({
        content: 'No catalog channel is configured yet. Run `/setup catalog #channel` first.',
        ephemeral: true
      });
      return;
    }

    await interaction.deferReply({ ephemeral: true });
    const count = await this.syncAllCatalog();

    this.repo.addAuditLog({
      action: 'CATALOG_SYNC',
      actorId: interaction.user.id,
      actorName: interaction.user.username,
      target: catalogChannelId,
      details: `Synced ${count} published cosmetic(s) to catalog channel`
    });

    await interaction.editReply({
      content: `Synced **${count}** published cosmetic(s) to <#${catalogChannelId}>.`
    });
  }

  private async handleCosmeticLookup(interaction: ChatInputCommandInteraction): Promise<void> {
    const query = interaction.options.getString('query', true);
    const matches = this.repo.searchCosmetics(query).filter((c) => c.status === 'published');

    if (matches.length === 0) {
      await interaction.reply({
        content: `No published cosmetic found matching \`${query}\`.`,
        ephemeral: true
      });
      return;
    }

    const item = matches[0];
    const { embed, files } = await this.buildCatalogEmbed(item);
    await interaction.reply({ embeds: [embed], files });
  }

  private async handleListCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const category = interaction.options.getString('category');
    let items = this.repo
      .getPublishedCosmetics()
      .sort((a, b) => (a.cosmetic_number ?? 9999) - (b.cosmetic_number ?? 9999));

    if (category) {
      items = items.filter((i) => i.category === category);
    }

    if (items.length === 0) {
      await interaction.reply({
        content: category ? `No published cosmetics in **${category}**.` : 'No published cosmetics yet.',
        ephemeral: true
      });
      return;
    }

    const lines = items.slice(0, 20).map((i) => {
      const num = i.cosmetic_number ?? '---';
      return (
        `**\`#${num}\` ${i.name}**\n` +
        `Category: \`${i.category}\` • Slot: \`${i.slot}\` • ID: \`${i.id}\``
      );
    });

    const embed = new EmbedBuilder()
      .setTitle(category ? `Cozmetics — ${category}` : 'Published Cozmetics')
      .setDescription(lines.join('\n\n') + (items.length > 20 ? `\n\n...and ${items.length - 20} more` : ''))
      .setColor(0x6366f1)
      .setFooter({ text: 'Use /cosmetic <number or name> to view full preview' });

    await interaction.reply({ embeds: [embed] });
  }

  private async handleStatsCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const published = this.repo.getPublishedCosmetics();
    const counts: Record<string, number> = {};
    for (const item of published) {
      counts[item.category] = (counts[item.category] || 0) + 1;
    }

    const breakdown = Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .map(([cat, cnt]) => `• **${cat}**: ${cnt}`)
      .join('\n');

    const embed = new EmbedBuilder()
      .setTitle('Cozmetics Catalogue Stats')
      .setColor(0x10b981)
      .addFields(
        { name: 'Total Published', value: `${published.length}`, inline: true },
        { name: 'Catalogue Revision', value: `v${this.repo.getRevision()}`, inline: true },
        { name: 'By Category', value: breakdown || 'None yet', inline: false }
      );

    await interaction.reply({ embeds: [embed] });
  }

  private async buildThumbnailAttachment(item: CosmeticRecord): Promise<{ files: AttachmentBuilder[]; attachmentUrl?: string }> {
    if (!item.thumbnail_filename) return { files: [] };
    const thumbPath = path.join(this.config.thumbnailsDir, path.basename(item.thumbnail_filename));
    if (!fs.existsSync(thumbPath)) return { files: [] };

    const ext = (path.extname(item.thumbnail_filename) || '.png').toLowerCase();
    const safeBase = `thumb_${item.cosmetic_number ?? 'item'}`;

    try {
      const meta = await sharp(thumbPath).metadata();
      const width = meta.width || 0;
      const height = meta.height || 0;
      const isAnimatedMultiFrame = (meta.pages ?? 1) > 1;

      // Upscale small pixel-art / low-res thumbnails to 512x512 using nearest-neighbor so they render big & crisp in Discord
      if (!isAnimatedMultiFrame && (width < 512 || height < 512)) {
        const upscaledBuffer = await sharp(thumbPath)
          .resize(512, 512, {
            fit: 'contain',
            background: { r: 0, g: 0, b: 0, alpha: 0 },
            kernel: 'nearest'
          })
          .png()
          .toBuffer();

        const filename = `${safeBase}.png`;
        return {
          files: [new AttachmentBuilder(upscaledBuffer, { name: filename })],
          attachmentUrl: `attachment://${filename}`
        };
      }
    } catch {
      // Fallback to raw file if sharp cannot process it
    }

    const safeName = `${safeBase}${ext}`;
    return {
      files: [new AttachmentBuilder(thumbPath, { name: safeName })],
      attachmentUrl: `attachment://${safeName}`
    };
  }

  private async buildCatalogEmbed(item: CosmeticRecord): Promise<{ embed: EmbedBuilder; files: AttachmentBuilder[] }> {
    const num = item.cosmetic_number ?? '---';
    const { files, attachmentUrl } = await this.buildThumbnailAttachment(item);

    const lines: string[] = [];
    if (item.description && item.description.trim()) {
      lines.push(item.description.trim(), '');
    }
    lines.push(
      `**Category:** \`${item.category}\``,
      `**Slot:** \`${item.slot}\``,
      `**Version:** \`v${item.version}\``,
      `**Cosmetic ID:** \`${item.id}\``,
      `**Animation:** ${item.is_animated ? 'Yes' : 'No'}`
    );

    const embed = new EmbedBuilder()
      .setTitle(`#${num} — ${item.name}`)
      .setColor(0x6366f1)
      .setDescription(lines.join('\n'))
      .setFooter({ text: `Author: ${item.author || 'Cozmetics Official'}` });

    if (attachmentUrl) {
      embed.setImage(attachmentUrl);
    }

    return { embed, files };
  }

  private async getTextChannel(channelId: string | null): Promise<TextChannel | null> {
    if (!this.client || !this.ready || !channelId) return null;
    try {
      const ch = await this.client.channels.fetch(channelId);
      if (ch && ch.isTextBased() && 'send' in ch) {
        return ch as TextChannel;
      }
    } catch {
      // ignore invalid/inaccessible channel
    }
    return null;
  }

  async logCosmeticAction(
    action: 'added' | 'updated' | 'published' | 'unpublished' | 'deleted',
    item: CosmeticRecord,
    actorName: string
  ): Promise<void> {
    const channel = await this.getTextChannel(this.repo.getSetting('log_channel_id'));
    if (!channel) return;

    const colorMap = {
      added: 0x10b981,
      published: 0x10b981,
      updated: 0x3b82f6,
      unpublished: 0xf59e0b,
      deleted: 0xef4444
    };
    const labelMap = {
      added: 'Cosmetic Added',
      published: 'Cosmetic Published',
      updated: 'Cosmetic Updated',
      unpublished: 'Cosmetic Unpublished',
      deleted: 'Cosmetic Deleted'
    };

    const num = item.cosmetic_number ?? '---';
    const { files, attachmentUrl } = await this.buildThumbnailAttachment(item);

    const embed = new EmbedBuilder()
      .setTitle(`${labelMap[action]} — #${num} ${item.name}`)
      .setColor(colorMap[action])
      .addFields(
        { name: 'Number', value: `#${num}`, inline: true },
        { name: 'ID', value: `\`${item.id}\``, inline: true },
        { name: 'By Admin', value: actorName, inline: true },
        { name: 'Category / Slot', value: `${item.category} / ${item.slot}`, inline: true },
        { name: 'Version', value: `v${item.version}`, inline: true },
        { name: 'Status', value: item.status, inline: true }
      )
      .setTimestamp();

    if (attachmentUrl) {
      embed.setImage(attachmentUrl);
    }

    await channel.send({ embeds: [embed], files }).catch((err) => {
      console.error('[Discord] Failed to send log embed:', err?.message || err);
    });
  }

  async logAdminAction(title: string, description: string, actorName: string, color = 0x6366f1): Promise<void> {
    const channel = await this.getTextChannel(this.repo.getSetting('log_channel_id'));
    if (!channel) return;

    const embed = new EmbedBuilder()
      .setTitle(title)
      .setDescription(description)
      .setColor(color)
      .setFooter({ text: `Actor: ${actorName}` })
      .setTimestamp();

    await channel.send({ embeds: [embed] }).catch(() => {});
  }

  async syncCosmeticToCatalog(item: CosmeticRecord): Promise<void> {
    const channel = await this.getTextChannel(this.repo.getSetting('catalog_channel_id'));
    if (!channel) return;

    if (item.status !== 'published') {
      await this.deleteCosmeticFromCatalog(item.discord_message_id);
      this.repo.updateDiscordMessageId(item.id, null);
      return;
    }

    const { embed, files } = await this.buildCatalogEmbed(item);

    if (item.discord_message_id) {
      try {
        const msg = await channel.messages.fetch(item.discord_message_id);
        await msg.edit({ embeds: [embed], files });
        return;
      } catch {
        // Message was deleted in Discord; re-post below
      }
    }

    try {
      const sent = await channel.send({ embeds: [embed], files });
      this.repo.updateDiscordMessageId(item.id, sent.id);
    } catch (err: any) {
      console.error('[Discord] Failed to post catalog embed:', err?.message || err);
    }
  }

  async deleteCosmeticFromCatalog(discordMessageId: string | null | undefined): Promise<void> {
    if (!discordMessageId) return;
    const channel = await this.getTextChannel(this.repo.getSetting('catalog_channel_id'));
    if (!channel) return;

    try {
      const msg = await channel.messages.fetch(discordMessageId);
      await msg.delete();
    } catch {
      // Ignore if already deleted
    }
  }

  async syncAllCatalog(): Promise<number> {
    const published = this.repo
      .getPublishedCosmetics()
      .sort((a, b) => (a.cosmetic_number ?? 9999) - (b.cosmetic_number ?? 9999));

    for (const item of published) {
      await this.syncCosmeticToCatalog(item);
    }
    return published.length;
  }
}
