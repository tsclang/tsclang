#include "runtime.h"
#include "std/fs.h"

int main(void) {
    TSC_INIT();
    TscFileStat info = tsc_fs_stat_sync(STR_LIT("./data.txt"));
    tsc_out_i64(info.size);
    tsc_out_ch('\n');
    return 0;
}
