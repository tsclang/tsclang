#include "runtime.h"

typedef struct { String name; int32_t age; } User;

static void User_free(User *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

int main(void) {
    TSC_INIT();
    User u = {0};
    { String _tsc_tmp = STR_LIT("Alice"); tsc_string_retain(_tsc_tmp); tsc_string_release(u.name); u.name = _tsc_tmp; }
    u.age = 30;
    tsc_out_string(u.name);
    tsc_out_ch('\n');
    tsc_out_i32(u.age);
    tsc_out_ch('\n');
    User_free(&u);
    return 0;
}
