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
  StringSelectMenuInteraction,
  ButtonInteraction,
  ModalSubmitInteraction,
  ActionRowBuilder,
  ChannelSelectMenuBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  TextChannel,
  Message,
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
        } else if (interaction.isStringSelectMenu()) {
          await this.handleStringSelect(interaction);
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

  private isStickyEnabled(): boolean {
    const val = this.repo.getSetting('sticky_enabled');
    return val === null ? true : val === 'true';
  }

  private getStickyConfig() {
    return {
      enabled: this.isStickyEnabled(),
      title: this.repo.getSetting('sticky_title') || 'Browse the Cozmetics Catalogue',
      description:
        this.repo.getSetting('sticky_description') ||
        'Want to search, filter, and check out all cosmetics in one place? Visit our live catalogue website!',
      buttonLabel: this.repo.getSetting('sticky_button_label') || 'Open Catalogue Website'
    };
  }

  private getAutoReactConfig() {
    const enabled = this.repo.getSetting('auto_react_enabled') === 'true';
    const raw = this.repo.getSetting('auto_react_emojis') || '❤️,🔥';
    const emojis = raw
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return { enabled, raw, emojis };
  }

  private buildSetupPanelPayload(statusNote?: string) {
    const logId = this.repo.getSetting('log_channel_id');
    const catId = this.repo.getSetting('catalog_channel_id');
    const cmdId = this.repo.getSetting('commands_channel_id');
    const sticky = this.getStickyConfig();
    const react = this.getAutoReactConfig();
    const locked = this.repo.getSetting('catalog_reactions_locked') === 'true';

    const embed = new EmbedBuilder()
      .setTitle('Cozmetics Bot & Channel Setup')
      .setColor(0x6366f1)
      .setDescription(
        (statusNote ? `${statusNote}\n\n` : '') +
          'Select any channel dropdown below to update **just that channel**, or use the buttons for advanced settings.\n\n' +
          `• **Log Channel:** ${this.describeChannel(logId)}\n` +
          `• **Catalog Showcase:** ${this.describeChannel(catId)}\n` +
          `• **Commands Channel:** ${this.describeChannel(cmdId)}\n\n` +
          `• **Sticky Footer Message:** ${sticky.enabled ? `\`ON\` — *${sticky.title}*` : '`OFF`'}\n` +
          `• **Auto-React on Catalog:** ${react.enabled ? `\`ON\` — ${react.emojis.join(' ')}` : '`OFF`'}\n` +
          `• **Catalog Channel Lock:** ${locked ? '`LOCKED` (users can only click bot reactions)' : '`UNLOCKED`'}`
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
        .setLabel('Set by ID')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('setup_sticky_open')
        .setLabel('Sticky Message')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('setup_react_open')
        .setLabel('Auto-React')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('setup_test_channels')
        .setLabel('Test Channels')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId('setup_clear_open')
        .setLabel('Clear Channel')
        .setStyle(ButtonStyle.Danger)
    );

    const row5 = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId('setup_clean_reactions')
        .setLabel('Clean Reactions')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('setup_toggle_reaction_lock')
        .setLabel(locked ? 'Unlock Catalog Reactions' : 'Lock Catalog Reactions')
        .setStyle(locked ? ButtonStyle.Success : ButtonStyle.Primary)
    );

    return {
      embeds: [embed],
      components: [row1, row2, row3, row4, row5]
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

  private async handleStringSelect(interaction: StringSelectMenuInteraction): Promise<void> {
    if (interaction.customId !== 'setup_clear_select') return;
    if (!this.hasDiscordPermission(interaction.user.id, 'manage_bot_settings')) {
      await interaction.reply({ content: 'You do not have permission to configure bot channels.', ephemeral: true });
      return;
    }

    const settingKey = interaction.values[0];
    const allowed = new Set(['log_channel_id', 'catalog_channel_id', 'commands_channel_id']);
    if (!allowed.has(settingKey)) return;

    this.repo.setSetting(settingKey, '');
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
      details: `Cleared ${settingKey} via /setup`
    });

    await interaction.update({
      content: `Cleared **${labelMap[settingKey]}**. Run \`/setup\` anytime to reconfigure.`,
      embeds: [],
      components: []
    });
  }

  private async handleButton(interaction: ButtonInteraction): Promise<void> {
    if (!interaction.customId.startsWith('setup_')) return;
    if (!this.hasDiscordPermission(interaction.user.id, 'manage_bot_settings')) {
      await interaction.reply({
        content: 'You do not have permission to configure bot channels.',
        ephemeral: true
      });
      return;
    }

    if (interaction.customId === 'setup_modal_open') {
      const modal = new ModalBuilder().setCustomId('setup_modal_submit').setTitle('Set Channels by ID');
      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('log_channel_id')
            .setLabel('Log Channel ID (leave blank to keep current)')
            .setStyle(TextInputStyle.Short)
            .setRequired(false)
            .setValue(this.repo.getSetting('log_channel_id') || '')
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('catalog_channel_id')
            .setLabel('Catalog Showcase Channel ID')
            .setStyle(TextInputStyle.Short)
            .setRequired(false)
            .setValue(this.repo.getSetting('catalog_channel_id') || '')
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('commands_channel_id')
            .setLabel('Commands Channel ID')
            .setStyle(TextInputStyle.Short)
            .setRequired(false)
            .setValue(this.repo.getSetting('commands_channel_id') || '')
        )
      );
      await interaction.showModal(modal);
      return;
    }

    if (interaction.customId === 'setup_sticky_open') {
      const sticky = this.getStickyConfig();
      const modal = new ModalBuilder().setCustomId('setup_sticky_submit').setTitle('Configure Sticky Footer Message');
      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('sticky_enabled')
            .setLabel('Enabled? (type "on" or "off")')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setValue(sticky.enabled ? 'on' : 'off')
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('sticky_title')
            .setLabel('Sticky Title')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setValue(sticky.title)
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('sticky_description')
            .setLabel('Sticky Message Text')
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true)
            .setValue(sticky.description)
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('sticky_button_label')
            .setLabel('Website Button Label')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setValue(sticky.buttonLabel)
        )
      );
      await interaction.showModal(modal);
      return;
    }

    if (interaction.customId === 'setup_react_open') {
      const react = this.getAutoReactConfig();
      const emoji1 = react.emojis[0] || '❤️';
      const emoji2 = react.emojis[1] || '';
      const modal = new ModalBuilder().setCustomId('setup_react_submit').setTitle('Configure Auto-React (Up to 2)');
      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('auto_react_enabled')
            .setLabel('Enabled? (type "on" or "off")')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setValue(react.enabled ? 'on' : 'off')
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('auto_react_emoji_1')
            .setLabel('Reaction 1 (emoji or custom <:name:id>)')
            .setStyle(TextInputStyle.Short)
            .setRequired(false)
            .setValue(emoji1)
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('auto_react_emoji_2')
            .setLabel('Reaction 2 (optional second reaction)')
            .setStyle(TextInputStyle.Short)
            .setRequired(false)
            .setValue(emoji2)
        )
      );
      await interaction.showModal(modal);
      return;
    }

    if (interaction.customId === 'setup_clean_reactions') {
      await interaction.deferUpdate();
      const result = await this.cleanCatalogReactions();
      await interaction.editReply(this.buildSetupPanelPayload(result));
      return;
    }

    if (interaction.customId === 'setup_toggle_reaction_lock') {
      await interaction.deferUpdate();
      const result = await this.toggleCatalogReactionLock();
      await interaction.editReply(this.buildSetupPanelPayload(result));
      return;
    }

    if (interaction.customId === 'setup_test_channels') {
      await interaction.deferReply({ ephemeral: true });
      const results = await this.testConfiguredChannels();
      await interaction.editReply({ content: results });
      return;
    }

    if (interaction.customId === 'setup_clear_open') {
      const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('setup_clear_select')
          .setPlaceholder('Choose a channel setting to clear...')
          .addOptions(
            { label: 'Clear Log Channel', value: 'log_channel_id' },
            { label: 'Clear Catalog Showcase Channel', value: 'catalog_channel_id' },
            { label: 'Clear Commands Channel', value: 'commands_channel_id' }
          )
      );
      await interaction.reply({
        content: 'Select which channel you want to unset:',
        components: [row],
        ephemeral: true
      });
    }
  }

  private async handleModalSubmit(interaction: ModalSubmitInteraction): Promise<void> {
    if (!this.hasDiscordPermission(interaction.user.id, 'manage_bot_settings')) {
      await interaction.reply({
        content: 'You do not have permission to configure bot channels.',
        ephemeral: true
      });
      return;
    }

    if (interaction.customId === 'setup_modal_submit') {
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
      return;
    }

    if (interaction.customId === 'setup_sticky_submit') {
      const enabledRaw = interaction.fields.getTextInputValue('sticky_enabled').trim().toLowerCase();
      const enabled = enabledRaw === 'on' || enabledRaw === 'true' || enabledRaw === 'yes';
      const title = interaction.fields.getTextInputValue('sticky_title').trim();
      const description = interaction.fields.getTextInputValue('sticky_description').trim();
      const buttonLabel = interaction.fields.getTextInputValue('sticky_button_label').trim();

      this.repo.setSetting('sticky_enabled', String(enabled));
      this.repo.setSetting('sticky_title', title);
      this.repo.setSetting('sticky_description', description);
      this.repo.setSetting('sticky_button_label', buttonLabel);

      this.repo.addAuditLog({
        action: 'BOT_SETTINGS',
        actorId: interaction.user.id,
        actorName: interaction.user.username,
        target: 'Sticky Message',
        details: `Updated sticky message (${enabled ? 'ON' : 'OFF'}: ${title})`
      });

      await this.refreshStickyMessage();

      await interaction.reply({
        ...this.buildSetupPanelPayload(`Sticky message updated (**${enabled ? 'ON' : 'OFF'}**).`),
        ephemeral: true
      });
      return;
    }

    if (interaction.customId === 'setup_react_submit') {
      const enabledRaw = interaction.fields.getTextInputValue('auto_react_enabled').trim().toLowerCase();
      const enabled = enabledRaw === 'on' || enabledRaw === 'true' || enabledRaw === 'yes';
      const e1 = this.resolveEmoji(interaction.fields.getTextInputValue('auto_react_emoji_1').trim(), interaction.guild);
      const e2 = this.resolveEmoji(interaction.fields.getTextInputValue('auto_react_emoji_2').trim(), interaction.guild);
      const combined = [e1, e2].filter(Boolean).slice(0, 2).join(',');

      this.repo.setSetting('auto_react_enabled', String(enabled));
      if (combined) {
        this.repo.setSetting('auto_react_emojis', combined);
      }

      this.repo.addAuditLog({
        action: 'BOT_SETTINGS',
        actorId: interaction.user.id,
        actorName: interaction.user.username,
        target: 'Auto-React',
        details: `Updated auto-react (${enabled ? 'ON' : 'OFF'}: ${combined || 'default'})`
      });

      await interaction.deferReply({ ephemeral: true });
      let statusNote = `Auto-React updated (**${enabled ? 'ON' : 'OFF'}**).`;
      if (enabled) {
        const resultMsg = await this.cleanCatalogReactions();
        statusNote = `Auto-React **ON** (${this.getAutoReactConfig().emojis.join(' ')}). ${resultMsg}`;
      }

      await interaction.editReply({
        ...this.buildSetupPanelPayload(statusNote)
      });
    }
  }

  private async testConfiguredChannels(): Promise<string> {
    const checks = [
      { label: 'Log Channel', key: 'log_channel_id' },
      { label: 'Catalog Showcase', key: 'catalog_channel_id' },
      { label: 'Commands Channel', key: 'commands_channel_id' }
    ];

    const lines: string[] = ['**Channel Permission Check:**'];
    for (const item of checks) {
      const id = this.repo.getSetting(item.key);
      if (!id) {
        lines.push(`• **${item.label}:** ⚠️ Not configured`);
        continue;
      }
      const ch = await this.getTextChannel(id);
      if (!ch) {
        lines.push(`• **${item.label}:** ❌ Cannot access <#${id}> (\`${id}\`)`);
        continue;
      }
      const me = ch.guild.members.me;
      const perms = me ? ch.permissionsFor(me) : null;
      const canSend = perms?.has(PermissionFlagsBits.SendMessages) ?? false;
      const canEmbed = perms?.has(PermissionFlagsBits.EmbedLinks) ?? false;
      const canAttach = perms?.has(PermissionFlagsBits.AttachFiles) ?? false;
      if (canSend && canEmbed && canAttach) {
        lines.push(`• **${item.label}:** ✅ <#${id}> (Send, Embed, Attach OK)`);
      } else {
        lines.push(
          `• **${item.label}:** ⚠️ <#${id}> missing: ${!canSend ? 'SendMessages ' : ''}${!canEmbed ? 'EmbedLinks ' : ''}${!canAttach ? 'AttachFiles' : ''}`
        );
      }
    }
    return lines.join('\n');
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
    actorName: string,
    changeDetails?: string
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
        { name: 'Cosmetic No.', value: `#${num}`, inline: true },
        { name: 'ID', value: `\`${item.id}\``, inline: true },
        { name: 'By Admin', value: actorName, inline: true },
        { name: 'Category / Slot', value: `${item.category} / ${item.slot}`, inline: true },
        { name: 'Version', value: `v${item.version}`, inline: true },
        { name: 'Status', value: item.status, inline: true }
      )
      .setTimestamp();

    if (changeDetails && changeDetails.trim()) {
      embed.addFields({
        name: action === 'updated' ? 'What Changed' : 'Details',
        value: changeDetails.trim().slice(0, 1024),
        inline: false
      });
    }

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

  private resolveEmoji(input: string, guild?: import('discord.js').Guild | null): string {
    const trimmed = input.trim();
    if (!trimmed) return '';
    // Already full custom emoji syntax <:name:id> or <a:name:id>
    if (/^<a?:[^:]+:\d+>$/.test(trimmed)) return trimmed;

    const emojisCache = guild?.emojis?.cache || this.client?.emojis.cache;
    // Numeric emoji ID
    if (/^\d{17,21}$/.test(trimmed)) {
      const found = emojisCache?.get(trimmed) || this.client?.emojis.cache.get(trimmed);
      return found ? found.toString() : trimmed;
    }

    // :name: or plain ASCII name -> look up server custom emoji by name
    const nameMatch = trimmed.match(/^:?([a-zA-Z0-9_]{2,32}):?$/);
    if (nameMatch) {
      const target = nameMatch[1].toLowerCase();
      const found =
        emojisCache?.find((e) => e.name?.toLowerCase() === target) ||
        this.client?.emojis.cache.find((e) => e.name?.toLowerCase() === target);
      if (found) return found.toString();
    }

    return trimmed;
  }

  private async applyAutoReactions(msg: Message): Promise<void> {
    const react = this.getAutoReactConfig();
    if (!react.enabled || react.emojis.length === 0) return;
    for (const rawEmoji of react.emojis.slice(0, 2)) {
      const resolved = this.resolveEmoji(rawEmoji, msg.guild);
      if (resolved) {
        await msg.react(resolved).catch(() => {});
      }
    }
  }

  async syncCatalogReactions(): Promise<string> {
    return this.cleanCatalogReactions();
  }

  private async cleanCatalogReactions(): Promise<string> {
    const channel = await this.getTextChannel(this.repo.getSetting('catalog_channel_id'));
    if (!channel) {
      return 'Catalog Showcase channel is not configured or unreachable.';
    }

    const stickyId = this.repo.getSetting('sticky_message_id');
    const seen = new Map<string, Message>();

    try {
      const recent = await channel.messages.fetch({ limit: 100 });
      for (const m of recent.values()) {
        if (m.id !== stickyId) seen.set(m.id, m);
      }
    } catch {
      // Fallback to tracked items below
    }

    const items = this.repo.getAllCosmetics();
    for (const item of items) {
      if (item.discord_message_id && item.discord_message_id !== stickyId && !seen.has(item.discord_message_id)) {
        try {
          const msg = await channel.messages.fetch(item.discord_message_id);
          seen.set(msg.id, msg);
        } catch {
          // Ignore deleted messages
        }
      }
    }

    let cleaned = 0;
    for (const msg of seen.values()) {
      try {
        await msg.reactions.removeAll();
        await this.applyAutoReactions(msg);
        cleaned++;
      } catch {
        // Missing ManageMessages or message deleted
      }
    }

    return `Cleaned all reactions on **${cleaned}** catalog message(s) and re-applied configured bot reactions.`;
  }

  private async toggleCatalogReactionLock(): Promise<string> {
    const channel = await this.getTextChannel(this.repo.getSetting('catalog_channel_id'));
    if (!channel) {
      return 'Catalog Showcase channel is not configured or unreachable.';
    }

    const nextLocked = this.repo.getSetting('catalog_reactions_locked') !== 'true';
    try {
      if (channel.guild.members.me) {
        await channel.permissionOverwrites.edit(channel.guild.members.me, {
          AddReactions: true,
          ManageMessages: true,
          SendMessages: true
        });
      }
      await channel.permissionOverwrites.edit(channel.guild.roles.everyone, {
        AddReactions: nextLocked ? false : null,
        SendMessages: nextLocked ? false : null
      });
      this.repo.setSetting('catalog_reactions_locked', String(nextLocked));
      return nextLocked
        ? 'Catalog channel **LOCKED**: users can only click the bot’s reactions.'
        : 'Catalog channel **UNLOCKED**: `@everyone` reaction/message overrides cleared.';
    } catch (err: any) {
      return `Failed to update channel permissions: ${err?.message || 'Missing Manage Channels / Manage Roles permission'}`;
    }
  }

  async refreshStickyMessage(): Promise<void> {
    const channel = await this.getTextChannel(this.repo.getSetting('catalog_channel_id'));
    if (!channel) return;

    const oldStickyId = this.repo.getSetting('sticky_message_id');
    if (oldStickyId) {
      try {
        const oldMsg = await channel.messages.fetch(oldStickyId);
        await oldMsg.delete();
      } catch {
        // Ignore if already deleted
      }
      this.repo.setSetting('sticky_message_id', '');
    }

    const sticky = this.getStickyConfig();
    if (!sticky.enabled) return;

    const embed = new EmbedBuilder()
      .setTitle(sticky.title)
      .setDescription(sticky.description)
      .setColor(0x5865f2);

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setLabel(sticky.buttonLabel)
        .setStyle(ButtonStyle.Link)
        .setURL(this.config.baseUrl)
    );

    try {
      const sent = await channel.send({ embeds: [embed], components: [row] });
      this.repo.setSetting('sticky_message_id', sent.id);
    } catch (err: any) {
      console.error('[Discord] Failed to post sticky message:', err?.message || err);
    }
  }

  async syncCosmeticToCatalog(item: CosmeticRecord, skipSticky = false): Promise<void> {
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
      await this.applyAutoReactions(sent);
      if (!skipSticky) {
        await this.refreshStickyMessage();
      }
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
      await this.syncCosmeticToCatalog(item, true);
    }
    await this.refreshStickyMessage();
    return published.length;
  }
}
