#include "runtime.h"

typedef struct { TscError _base; String table; int32_t row; } DbError;
static DbError DbError_new(String table, int32_t row) { DbError s = {0}; s.table = table; tsc_string_retain(s.table); s.row = row; return s; }

typedef struct { bool ok; union { int _dummy; DbError error; }; } Result_void_DbError;

Result_void_DbError fail(void) {
    return (Result_void_DbError){.ok = false, .error = DbError_new(STR_LIT("users"), 7)};
}

static void DbError_free(DbError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
    tsc_string_release(self->table);
}

static void Result_void_DbError_free(Result_void_DbError *r) {
    if (!r->ok) {
        DbError_free(&r->error);
    }
}

int main(void) {
    TSC_INIT();
    Result_void_DbError _res_0 = fail();
    if (!_res_0.ok) {
        DbError e = _res_0.error;
        tsc_out_string(e.table);
        tsc_out_ch('\n');
        String _tmp_1 = tsc_i32_to_string(e.row);
        tsc_out_string(_tmp_1);
        tsc_out_ch('\n');
        tsc_string_release(_tmp_1);
    }
    Result_void_DbError_free(&_res_0);
    return 0;
}
