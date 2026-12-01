/*
 * This file is part of OpenTTD.
 * OpenTTD is free software; you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, version 2.
 * OpenTTD is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU General Public License for more details. You should have received a copy of the GNU General Public License along with OpenTTD. If not, see <https://www.gnu.org/licenses/old-licenses/gpl-2.0>.
 */

/** @file test_tile_loop_blocks.cpp EduCraft: the block tile loop of big maps visits every tile once per cycle. */

#include "../stdafx.h"

#include "../3rdparty/catch2/catch.hpp"

#include "../map_func.h"
#include "../landscape.h"

#include "../safeguards.h"

static void CheckFullCycle(uint map_bits)
{
	const uint32_t blocks = 1U << (map_bits - 6);
	std::vector<uint8_t> seen(size_t{1} << map_bits, 0);
	auto visit = [&](uint32_t block) {
		for (uint i = 0; i < 64; i++) seen[TileLoopBlockTile(block, i).base()]++;
	};

	/* Block 0 runs separately, the LFSR visits all other blocks once and returns to its start. */
	visit(0);
	uint32_t block = 1;
	for (uint32_t n = 1; n < blocks; n++) {
		REQUIRE(block != 0);
		REQUIRE(block < blocks);
		visit(block);
		block = NextTileLoopBlock(block, map_bits);
	}
	CHECK(block == 1);
	CHECK(std::ranges::all_of(seen, [](uint8_t v) { return v == 1; }));
}

TEST_CASE("EduTileLoopBlocks - every tile once per cycle on 2048x2048")
{
	CheckFullCycle(22);
}

TEST_CASE("EduTileLoopBlocks - every tile once per cycle on 4096x4096")
{
	CheckFullCycle(24);
}

TEST_CASE("EduTileLoopBlocks - state from a per-tile save becomes a valid block")
{
	CHECK(TileLoopBlockState(0x800000, 24) == 0x20000); // old per-tile state, above the block range
	CHECK(TileLoopBlockState(5, 24) == 5);               // already a block
	CHECK(TileLoopBlockState(0, 24) == 1);               // never zero
	CHECK(TileLoopBlockState(0xFFFFFF, 24) < (1U << 18));
}
