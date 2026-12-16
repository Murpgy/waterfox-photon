/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include <gtest/gtest.h>

#include <cstdint>
#include <cstring>

#include "MediaData.h"
#include "mozilla/RefPtr.h"
#include "nsTArray.h"

using namespace mozilla;
using mozilla::media::TimeUnit;

namespace {

RefPtr<MediaRawData> MakeSample(size_t aPayloadSize,
                                size_t aAlphaSize = 0) {
  nsTArray<uint8_t> payload(aPayloadSize);
  for (size_t i = 0; i < aPayloadSize; ++i) {
    payload.AppendElement(static_cast<uint8_t>(i & 0xff));
  }
  nsTArray<uint8_t> alpha(aAlphaSize);
  for (size_t i = 0; i < aAlphaSize; ++i) {
    alpha.AppendElement(static_cast<uint8_t>((i + 7) & 0xff));
  }
  RefPtr<MediaRawData> sample = new MediaRawData(
      payload.Elements(), payload.Length(), alpha.Elements(), alpha.Length());
  sample->mTime = TimeUnit::FromMicroseconds(1000000);
  sample->mTimecode = TimeUnit::FromMicroseconds(900000);
  sample->mDuration = TimeUnit::FromMicroseconds(40000);
  sample->mKeyframe = true;
  sample->mEOS = false;
  return sample;
}

}  // namespace

TEST(MediaRawDataSpill, MetadataRoundTrip)
{
  RefPtr<MediaRawData> sample = MakeSample(1024, 64);
  ASSERT_FALSE(sample->IsSpilled());

  sample->SetSpillInfo(4096, 1024, 64);
  EXPECT_TRUE(sample->IsSpilled());
  EXPECT_EQ(sample->SpillOffset(), 4096u);
  EXPECT_EQ(sample->SpillSize(), 1024u);
  EXPECT_EQ(sample->SpillAlphaSize(), 64u);

  sample->ClearSpillInfo();
  EXPECT_FALSE(sample->IsSpilled());
  EXPECT_EQ(sample->SpillSize(), 0u);
  EXPECT_EQ(sample->SpillAlphaSize(), 0u);
}

TEST(MediaRawDataSpill, FitsInUint32Range)
{
  // Spill offsets are 64-bit but sizes/alpha sizes are stored as uint32_t.
  RefPtr<MediaRawData> sample = MakeSample(1);
  const uint64_t offset = uint64_t(UINT32_MAX) + 12345;
  sample->SetSpillInfo(offset, 0, 0);
  EXPECT_TRUE(sample->IsSpilled());
  EXPECT_EQ(sample->SpillOffset(), offset);
  EXPECT_EQ(sample->SpillSize(), 0u);
  EXPECT_EQ(sample->SpillAlphaSize(), 0u);
}

TEST(MediaRawDataSpill, ClearDataReleasesPayloadButKeepsSpillInfo)
{
  RefPtr<MediaRawData> sample = MakeSample(4096, 128);
  const size_t before = sample->ComputedSizeOfIncludingThis();
  ASSERT_GT(before, sizeof(MediaRawData));
  ASSERT_EQ(sample->Size(), 4096u);
  ASSERT_EQ(sample->AlphaSize(), 128u);

  sample->SetSpillInfo(8192, 4096, 128);
  sample->ClearData();

  EXPECT_EQ(sample->Size(), 0u);
  EXPECT_EQ(sample->AlphaSize(), 0u);
  EXPECT_LT(sample->ComputedSizeOfIncludingThis(), before);
  EXPECT_TRUE(sample->IsSpilled());
  EXPECT_EQ(sample->SpillOffset(), 8192u);
  EXPECT_EQ(sample->SpillSize(), 4096u);
  EXPECT_EQ(sample->SpillAlphaSize(), 128u);
}

TEST(MediaRawDataSpill, CloneSpilledCopiesMetadataWithoutPayload)
{
  RefPtr<MediaRawData> sample = MakeSample(2048, 32);
  sample->SetSpillInfo(123456, 2048, 32);
  sample->ClearData();

  RefPtr<MediaRawData> clone = sample->Clone();
  ASSERT_TRUE(clone);

  EXPECT_TRUE(clone->IsSpilled());
  EXPECT_EQ(clone->SpillOffset(), 123456u);
  EXPECT_EQ(clone->SpillSize(), 2048u);
  EXPECT_EQ(clone->SpillAlphaSize(), 32u);
  EXPECT_EQ(clone->Size(), 0u);
  EXPECT_EQ(clone->AlphaSize(), 0u);

  // Sample metadata must survive cloning.
  EXPECT_EQ(clone->mTime, sample->mTime);
  EXPECT_EQ(clone->mTimecode, sample->mTimecode);
  EXPECT_EQ(clone->mDuration, sample->mDuration);
  EXPECT_EQ(clone->mKeyframe, sample->mKeyframe);
  EXPECT_EQ(clone->mEOS, sample->mEOS);
  EXPECT_EQ(clone->ComputedSizeOfIncludingThis(),
            sample->ComputedSizeOfIncludingThis());
}

TEST(MediaRawDataSpill, CloneLoadedCopiesPayloadAndDoesNotBlendSpillInfo)
{
  // A restored sample has no spill info and must deep-copy its payload.
  RefPtr<MediaRawData> sample = MakeSample(512, 16);
  ASSERT_FALSE(sample->IsSpilled());

  RefPtr<MediaRawData> clone = sample->Clone();
  ASSERT_TRUE(clone);
  EXPECT_FALSE(clone->IsSpilled());
  ASSERT_EQ(clone->Size(), 512u);
  ASSERT_EQ(clone->AlphaSize(), 16u);
  EXPECT_EQ(memcmp(clone->Data(), sample->Data(), sample->Size()), 0);
  EXPECT_EQ(memcmp(clone->AlphaData(), sample->AlphaData(),
                   sample->AlphaSize()),
            0);
}

TEST(MediaRawDataSpill, EmptyPayloadClone)
{
  RefPtr<MediaRawData> sample = MakeSample(0, 0);
  sample->SetSpillInfo(0, 0, 0);

  RefPtr<MediaRawData> clone = sample->Clone();
  ASSERT_TRUE(clone);
  EXPECT_TRUE(clone->IsSpilled());
  EXPECT_EQ(clone->SpillOffset(), 0u);
  EXPECT_EQ(clone->SpillSize(), 0u);
  EXPECT_EQ(clone->SpillAlphaSize(), 0u);
  EXPECT_EQ(clone->Size(), 0u);
  EXPECT_EQ(clone->AlphaSize(), 0u);
}
