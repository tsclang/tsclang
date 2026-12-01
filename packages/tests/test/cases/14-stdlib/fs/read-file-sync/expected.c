#include "runtime.h"
#include "std/fs.h"

int main(void) {
    TSC_INIT();
    const String content = tsc_fs_read_sync(STR_LIT("./data.txt"));
    tsc_out_string(content);
    tsc_out_ch('\n');
    tsc_string_release(content);
    return 0;
}
