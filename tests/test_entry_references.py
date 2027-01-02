"""Entities named in the settings of an integration hang on the device of the sub-entry, else on the integration."""

from __future__ import annotations

from datetime import UTC, datetime
from types import SimpleNamespace

import pytest

pytest.importorskip("homeassistant")
pytest.importorskip("pytest_homeassistant_custom_component")

from homeassistant.core import HomeAssistant  # noqa: E402

from custom_components.ha_housekeeper.dashboard_analysis import entry_list_name  # noqa: E402
from custom_components.ha_housekeeper.inventory import InventoryScanner  # noqa: E402


async def test_sub_entry_reference_hangs_on_its_device(hass: HomeAssistant, monkeypatch) -> None:
    subs = {
        "s1": SimpleNamespace(
            subentry_id="s1", title="Konvektor Bad", data={"thermostat_sensor": "sensor.t"}
        ),
        "s2": SimpleNamespace(subentry_id="s2", title="Ohne Gerät", data={"room": "sensor.t"}),
    }
    entry = SimpleNamespace(
        entry_id="E", domain="pio", source="user", data={}, options={}, subentries=subs
    )
    scanner = InventoryScanner(hass)
    monkeypatch.setattr(scanner, "_subentry_devices", lambda: {("E", "s1"): ["D1"]})
    with monkeypatch.context() as local:
        local.setattr(hass.config_entries, "async_entries", lambda *a, **k: [entry])
        edges, _ = scanner._helper_inventory({"entity": {"sensor.t"}}, datetime.now(UTC), True)

    found = {(e["source"], e["target"], e["location"], e["confidence"]) for e in edges}
    assert found == {
        ("device:D1", "entity:sensor.t", "thermostat_sensor", "certain"),
        ("config_entry:E", "entity:sensor.t", "Ohne Gerät/room", "certain"),
    }


async def test_options_shadow_matching_data_keys_for_entry_references(
    hass: HomeAssistant, monkeypatch
) -> None:
    entry = SimpleNamespace(
        entry_id="E",
        domain="thermal_comfort",
        source="user",
        data={
            "humidity_sensor": "sensor.old_humidity",
            "outdoor_sensor": "sensor.old_outdoor",
            "temperature_sensor": "sensor.only_in_data",
        },
        options={
            "humidity_sensor": "sensor.new_humidity",
            "outdoor_sensor": None,
        },
        subentries={},
    )
    scanner = InventoryScanner(hass)
    known = {
        "sensor.old_humidity",
        "sensor.old_outdoor",
        "sensor.only_in_data",
        "sensor.new_humidity",
    }
    with monkeypatch.context() as local:
        local.setattr(hass.config_entries, "async_entries", lambda *a, **k: [entry])
        edges, _ = scanner._helper_inventory({"entity": known}, datetime.now(UTC), True)

    found = {(e["source"], e["target"], e["location"], e["confidence"]) for e in edges}
    assert found == {
        ("config_entry:E", "entity:sensor.only_in_data", "data/temperature_sensor", "certain"),
        ("config_entry:E", "entity:sensor.new_humidity", "options/humidity_sensor", "certain"),
    }


def test_list_entry_gets_its_name_only_when_it_is_sure() -> None:
    options = {
        "room_names": ["Bad", "Küche", ""],
        "co2_sensor_names": ["A", "B", "C"],
        "room_co2_entities": [None, "sensor.t", "sensor.u"],
        "room_short": ["sensor.t"],
        "other": ["sensor.t", "sensor.t", "sensor.t"],
    }
    parts = [("data", {}), ("options", options)]
    assert entry_list_name(parts, "options/room_co2_entities/1") == "Küche"
    for location in (
        "options/room_co2_entities/2",  # the name is empty
        "options/room_short/0",  # the lists differ in length
        "options/other/1",  # no list of names belongs to it
        "options/room_co2_entities",
        "data/room_co2_entities/1",
    ):
        assert entry_list_name(parts, location) is None
    twice = [("options", {**options, "names": ["x", "y", "z"]})]
    assert entry_list_name(twice, "options/room_co2_entities/1") is None
