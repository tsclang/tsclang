#include "runtime.h"
#include "std/fs.h"

int main(void) {
    TSC_INIT();
    const TscDirEntryArray entries = tsc_fs_readdir_sync(STR_LIT("."));
    tsc_out_u64((uint64_t)entries.length);
    tsc_out_ch('\n');
    return 0;
}
