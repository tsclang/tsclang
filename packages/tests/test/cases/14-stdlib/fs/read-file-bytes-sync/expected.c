#include "runtime.h"
#include "std/fs.h"

int main(void) {
    TSC_INIT();
    Array_u8 data = tsc_fs_read_bytes_sync(STR_LIT("./data.bin"));
    tsc_out_u64((uint64_t)data.length);
    tsc_out_ch('\n');
    tsc_array_free_u8(&data);
    return 0;
}
