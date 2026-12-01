#include "runtime.h"
#include "std/fs.h"

int main(void) {
    TSC_INIT();
    const bool ok = tsc_fs_exists_sync(STR_LIT("./data.txt"));
    tsc_out_bool(ok);
    tsc_out_ch('\n');
    return 0;
}
